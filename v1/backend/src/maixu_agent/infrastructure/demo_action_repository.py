import json
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.agent.risk import DeterministicRiskEvaluator
from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.domain.decisioning import CandidateSolution, ProposedActionType, ReviewDecision
from maixu_agent.domain.demo_actions import (
    DemoActionApproval,
    DemoActionApprovalRequest,
    DemoActionCreateRequest,
    DemoActionListResponse,
    DemoActionRun,
    DemoActionStatus,
    DemoApprovalDecision,
)


class DemoActionConflict(RuntimeError):
    pass


class DemoActionNotFound(LookupError):
    pass


class DemoActionRepository:
    """Controlled write path for the local demo database only.

    The API layer must call ``ensure_demo_sandbox`` before constructing this
    repository. No method is exposed through the normal tool registry, so the
    LLM cannot bypass approval or execute arbitrary SQL.
    """

    EXECUTABLE_ACTIONS = {
        ProposedActionType.INVENTORY_HOLD_DRAFT,
        ProposedActionType.QUALITY_REINSPECTION_DRAFT,
    }
    APPROVER_DEPARTMENTS = {"QUALITY", "MGMT"}

    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create_from_mission(
        self,
        mission_id: int,
        mission_no: str,
        payload: DemoActionCreateRequest,
    ) -> DemoActionRun:
        with self.engine.begin() as connection:
            output_payload = connection.execute(
                text(
                    """
                    SELECT output_payload
                    FROM agent_runs
                    WHERE mission_id = :mission_id
                      AND run_status = 'SUCCEEDED'
                      AND output_payload IS NOT NULL
                    ORDER BY agent_run_id DESC
                    LIMIT 1
                    FOR UPDATE
                    """
                ),
                {"mission_id": mission_id},
            ).scalar_one_or_none()
            if output_payload is None:
                raise DemoActionConflict("任务尚未形成可执行的调查结果")
            result = AgentInvestigationResult.model_validate(
                self._decode_json(output_payload)
            )
            if result.solution_portfolio is None:
                raise DemoActionConflict("该任务没有候选处理方案")
            candidate = next(
                (
                    item
                    for item in result.solution_portfolio.candidates
                    if item.solution_key == payload.solution_key
                ),
                None,
            )
            if candidate is None:
                raise ValueError("solution_key does not exist in this mission")
            if payload.action_index >= len(candidate.actions):
                raise ValueError("action_index is outside the selected solution")
            action = candidate.actions[payload.action_index]
            if action.action_type not in self.EXECUTABLE_ACTIONS:
                raise DemoActionConflict(
                    "该动作只允许形成草案；演示沙盒仅开放批次冻结和质量复检"
                )

            batch_exists = connection.execute(
                text(
                    "SELECT COUNT(*) FROM production_batches "
                    "WHERE batch_no = :batch_no"
                ),
                {"batch_no": payload.production_batch_no},
            ).scalar_one()
            if not int(batch_exists):
                raise ValueError("production_batch_no does not exist")

            evidence_rows = connection.execute(
                text(
                    """
                    SELECT e.evidence_no, e.evidence_payload
                    FROM tool_evidence e
                    JOIN tool_invocations i
                      ON i.tool_invocation_id = e.tool_invocation_id
                    WHERE i.mission_id = :mission_id
                    """
                ),
                {"mission_id": mission_id},
            ).mappings().all()
            evidence_by_no = {
                str(row["evidence_no"]): self._decode_json(row["evidence_payload"])
                for row in evidence_rows
            }
            missing = set(action.evidence_numbers) - set(evidence_by_no)
            if missing:
                raise DemoActionConflict(
                    f"动作引用了不属于该任务的证据：{', '.join(sorted(missing))}"
                )
            if not any(
                self._contains_value(evidence_by_no[number], payload.production_batch_no)
                for number in action.evidence_numbers
            ):
                raise DemoActionConflict("所选证据没有覆盖目标生产批次")

            single_action_candidate = CandidateSolution(
                solution_key=candidate.solution_key,
                title=candidate.title,
                summary=candidate.summary,
                actions=[action],
                advantages=candidate.advantages,
                tradeoffs=candidate.tradeoffs,
            )
            assessment = DeterministicRiskEvaluator().evaluate(
                single_action_candidate,
                Decimal(str(result.validation.evidence_coverage)),
            )
            required_approvals = {
                ReviewDecision.REQUIRE_APPROVAL: 1,
                ReviewDecision.REQUIRE_DUAL_APPROVAL: 2,
            }.get(assessment.decision)
            if required_approvals is None:
                raise DemoActionConflict("风险门控未允许该动作进入执行审批")

            before = self._batch_snapshot(connection, payload.production_batch_no)
            action_no = f"DA-{datetime.now():%Y%m%d}-{uuid4().hex[:10].upper()}"
            inserted = connection.execute(
                text(
                    """
                    INSERT INTO demo_action_runs (
                        action_no, mission_id, action_type, action_title,
                        target_type, target_reference, evidence_numbers,
                        risk_level, review_decision, required_approvals,
                        action_status, before_snapshot
                    ) VALUES (
                        :action_no, :mission_id, :action_type, :action_title,
                        'PRODUCTION_BATCH', :target_reference, :evidence_numbers,
                        :risk_level, :review_decision, :required_approvals,
                        'PENDING_APPROVAL', :before_snapshot
                    )
                    """
                ),
                {
                    "action_no": action_no,
                    "mission_id": mission_id,
                    "action_type": action.action_type.value,
                    "action_title": action.title,
                    "target_reference": payload.production_batch_no,
                    "evidence_numbers": json.dumps(
                        action.evidence_numbers, ensure_ascii=False
                    ),
                    "risk_level": assessment.risk_level.value,
                    "review_decision": assessment.decision.value,
                    "required_approvals": required_approvals,
                    "before_snapshot": json.dumps(before, ensure_ascii=False),
                },
            )
            action_id = int(inserted.lastrowid)
            connection.execute(
                text(
                    "UPDATE missions SET mission_status = 'ACTION_PENDING', "
                    "completed_at = NULL WHERE mission_id = :mission_id"
                ),
                {"mission_id": mission_id},
            )
        return self.get(action_id, mission_no=mission_no)

    def list_for_mission(
        self, mission_id: int, mission_no: str
    ) -> DemoActionListResponse:
        with self.engine.connect() as connection:
            action_ids = connection.execute(
                text(
                    "SELECT action_id FROM demo_action_runs "
                    "WHERE mission_id = :mission_id ORDER BY action_id"
                ),
                {"mission_id": mission_id},
            ).scalars().all()
        return DemoActionListResponse(
            mission_no=mission_no,
            items=[self.get(int(action_id), mission_no=mission_no) for action_id in action_ids],
        )

    def get(self, action_id: int, *, mission_no: str | None = None) -> DemoActionRun:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT a.*, m.mission_no,
                           COALESCE(SUM(ap.decision = 'APPROVED'), 0) AS approval_count
                    FROM demo_action_runs a
                    JOIN missions m ON m.mission_id = a.mission_id
                    LEFT JOIN demo_action_approvals ap ON ap.action_id = a.action_id
                    WHERE a.action_id = :action_id
                    GROUP BY a.action_id
                    """
                ),
                {"action_id": action_id},
            ).mappings().one_or_none()
            if row is None or (mission_no is not None and row["mission_no"] != mission_no):
                raise DemoActionNotFound("演示动作不存在")
            approvals = connection.execute(
                text(
                    """
                    SELECT ap.approval_id, e.employee_code AS approver_employee_code,
                           e.employee_name AS approver_name,
                           ap.approver_role, ap.approver_department,
                           ap.decision, ap.comments, ap.decided_at
                    FROM demo_action_approvals ap
                    JOIN employees e ON e.employee_id = ap.approver_employee_id
                    WHERE ap.action_id = :action_id
                    ORDER BY ap.approval_id
                    """
                ),
                {"action_id": action_id},
            ).mappings().all()
        data = dict(row)
        for field in (
            "evidence_numbers",
            "before_snapshot",
            "after_snapshot",
            "verification_snapshot",
        ):
            data[field] = self._decode_json(data[field])
        data["approval_count"] = int(data["approval_count"] or 0)
        data["approvals"] = [DemoActionApproval.model_validate(item) for item in approvals]
        return DemoActionRun.model_validate(data)

    def approve(
        self,
        action_id: int,
        payload: DemoActionApprovalRequest,
    ) -> DemoActionRun:
        with self.engine.begin() as connection:
            action = self._lock_action(connection, action_id)
            if action["action_status"] not in {"PENDING_APPROVAL", "APPROVED"}:
                raise DemoActionConflict("该动作当前不能审批")
            employee = connection.execute(
                text(
                    """
                    SELECT e.employee_id, e.employee_code, e.employee_name,
                           e.job_title, e.is_approver, e.is_active,
                           d.department_code, d.department_name
                    FROM employees e
                    JOIN departments d ON d.department_id = e.department_id
                    WHERE e.employee_code = :employee_code
                    """
                ),
                {"employee_code": payload.approver_employee_code},
            ).mappings().one_or_none()
            if employee is None or not bool(employee["is_active"]):
                raise PermissionError("审批人不存在或已停用")
            if not bool(employee["is_approver"]):
                raise PermissionError("该员工没有审批权限")
            if employee["department_code"] not in self.APPROVER_DEPARTMENTS:
                raise PermissionError("该动作仅允许质量部或经营管理部审批人审批")
            duplicate = connection.execute(
                text(
                    "SELECT COUNT(*) FROM demo_action_approvals "
                    "WHERE action_id = :action_id AND approver_employee_id = :employee_id"
                ),
                {"action_id": action_id, "employee_id": employee["employee_id"]},
            ).scalar_one()
            if int(duplicate):
                raise DemoActionConflict("同一审批人不能重复审批")

            if (
                payload.decision == DemoApprovalDecision.APPROVED
                and int(action["required_approvals"]) == 2
            ):
                approved_departments = set(
                    connection.execute(
                        text(
                            "SELECT approver_department FROM demo_action_approvals "
                            "WHERE action_id = :action_id AND decision = 'APPROVED'"
                        ),
                        {"action_id": action_id},
                    ).scalars()
                )
                if employee["department_name"] in approved_departments:
                    raise DemoActionConflict("双人审批必须由质量部和经营管理部分别完成")

            now = datetime.now()
            connection.execute(
                text(
                    """
                    INSERT INTO demo_action_approvals (
                        action_id, approver_employee_id, approver_role,
                        approver_department, decision, comments, decided_at
                    ) VALUES (
                        :action_id, :employee_id, :role,
                        :department, :decision, :comments, :decided_at
                    )
                    """
                ),
                {
                    "action_id": action_id,
                    "employee_id": employee["employee_id"],
                    "role": employee["job_title"],
                    "department": employee["department_name"],
                    "decision": payload.decision.value,
                    "comments": payload.comments,
                    "decided_at": now,
                },
            )
            if payload.decision == DemoApprovalDecision.REJECTED:
                new_status = DemoActionStatus.REJECTED.value
                connection.execute(
                    text(
                        "UPDATE missions SET mission_status = 'PARTIAL', "
                        "completed_at = :now WHERE mission_id = :mission_id"
                    ),
                    {"now": now, "mission_id": action["mission_id"]},
                )
            else:
                approved_count = int(
                    connection.execute(
                        text(
                            "SELECT COUNT(*) FROM demo_action_approvals "
                            "WHERE action_id = :action_id AND decision = 'APPROVED'"
                        ),
                        {"action_id": action_id},
                    ).scalar_one()
                )
                new_status = (
                    DemoActionStatus.APPROVED.value
                    if approved_count >= int(action["required_approvals"])
                    else DemoActionStatus.PENDING_APPROVAL.value
                )
            connection.execute(
                text(
                    "UPDATE demo_action_runs SET action_status = :status "
                    "WHERE action_id = :action_id"
                ),
                {"status": new_status, "action_id": action_id},
            )
        return self.get(action_id)

    def execute(self, action_id: int, idempotency_key: str) -> DemoActionRun:
        if not 8 <= len(idempotency_key) <= 120:
            raise ValueError("Idempotency-Key must contain 8 to 120 characters")
        with self.engine.begin() as connection:
            prior = connection.execute(
                text(
                    "SELECT action_id FROM demo_action_runs "
                    "WHERE execute_idempotency_key = :key"
                ),
                {"key": idempotency_key},
            ).scalar_one_or_none()
            if prior is not None:
                if int(prior) != action_id:
                    raise DemoActionConflict("该幂等键已用于其他动作")
                return self.get(action_id)

            action = self._lock_action(connection, action_id)
            if action["action_status"] != DemoActionStatus.APPROVED.value:
                raise DemoActionConflict("动作尚未完成审批，不能执行")
            before = self._batch_snapshot(connection, action["target_reference"])
            batch_id = int(before["production_batch_id"])
            now = datetime.now()
            if action["action_type"] == ProposedActionType.INVENTORY_HOLD_DRAFT.value:
                connection.execute(
                    text(
                        "UPDATE production_batches SET quality_status = 'HOLD' "
                        "WHERE production_batch_id = :batch_id"
                    ),
                    {"batch_id": batch_id},
                )
                connection.execute(
                    text(
                        "UPDATE inventory_lots SET quality_status = 'HOLD' "
                        "WHERE production_batch_id = :batch_id"
                    ),
                    {"batch_id": batch_id},
                )
            elif action["action_type"] == ProposedActionType.QUALITY_REINSPECTION_DRAFT.value:
                inspector_id = connection.execute(
                    text(
                        """
                        SELECT e.employee_id
                        FROM employees e
                        JOIN departments d ON d.department_id = e.department_id
                        WHERE d.department_code = 'QUALITY' AND e.is_active = TRUE
                        ORDER BY e.is_approver DESC, e.employee_id
                        LIMIT 1
                        """
                    )
                ).scalar_one()
                connection.execute(
                    text(
                        """
                        INSERT INTO quality_inspections (
                            inspection_no, inspection_type, subject_type,
                            subject_reference, inspected_at, inspector_id,
                            result, defect_rate, notes
                        ) VALUES (
                            :inspection_no, 'COMPLAINT_RECHECK', 'PRODUCTION_BATCH',
                            :batch_no, :now, :inspector_id,
                            'PENDING', NULL, :notes
                        )
                        """
                    ),
                    {
                        "inspection_no": f"QI-DEMO-{action_id}",
                        "batch_no": action["target_reference"],
                        "now": now,
                        "inspector_id": inspector_id,
                        "notes": f"演示动作 {action['action_no']} 发起的投诉复检",
                    },
                )
                connection.execute(
                    text(
                        "UPDATE production_batches SET quality_status = 'HOLD' "
                        "WHERE production_batch_id = :batch_id"
                    ),
                    {"batch_id": batch_id},
                )
                connection.execute(
                    text(
                        "UPDATE inventory_lots SET quality_status = 'HOLD' "
                        "WHERE production_batch_id = :batch_id"
                    ),
                    {"batch_id": batch_id},
                )
            else:
                raise DemoActionConflict("该动作类型不在演示执行白名单中")

            after = self._batch_snapshot(connection, action["target_reference"])
            connection.execute(
                text(
                    """
                    UPDATE demo_action_runs
                    SET action_status = 'EXECUTED', before_snapshot = :before_snapshot,
                        after_snapshot = :after_snapshot,
                        execute_idempotency_key = :idempotency_key,
                        executed_at = :executed_at
                    WHERE action_id = :action_id
                    """
                ),
                {
                    "before_snapshot": json.dumps(before, ensure_ascii=False),
                    "after_snapshot": json.dumps(after, ensure_ascii=False),
                    "idempotency_key": idempotency_key,
                    "executed_at": now,
                    "action_id": action_id,
                },
            )
            connection.execute(
                text(
                    "UPDATE missions SET mission_status = 'VERIFYING', completed_at = NULL "
                    "WHERE mission_id = :mission_id"
                ),
                {"mission_id": action["mission_id"]},
            )
        return self.get(action_id)

    def verify(self, action_id: int) -> DemoActionRun:
        with self.engine.begin() as connection:
            action = self._lock_action(connection, action_id)
            if action["action_status"] in {
                DemoActionStatus.VERIFIED.value,
                DemoActionStatus.VERIFICATION_FAILED.value,
            }:
                return self.get(action_id)
            if action["action_status"] != DemoActionStatus.EXECUTED.value:
                raise DemoActionConflict("动作尚未执行，不能复验")
            snapshot = self._batch_snapshot(connection, action["target_reference"])
            criteria = [
                {
                    "criterion": "生产批次进入冻结状态",
                    "passed": snapshot["batch_quality_status"] == "HOLD",
                    "actual": snapshot["batch_quality_status"],
                },
                {
                    "criterion": "关联库存批次全部冻结",
                    "passed": bool(snapshot["lot_count"])
                    and snapshot["held_lot_count"] == snapshot["lot_count"],
                    "actual": f"{snapshot['held_lot_count']}/{snapshot['lot_count']}",
                },
                {
                    "criterion": "冻结批次可用库存归零",
                    "passed": Decimal(str(snapshot["available_qty"])) == 0,
                    "actual": snapshot["available_qty"],
                },
            ]
            if action["action_type"] == ProposedActionType.QUALITY_REINSPECTION_DRAFT.value:
                criteria.append(
                    {
                        "criterion": "已生成待处理的投诉复检单",
                        "passed": int(snapshot["pending_reinspection_count"]) >= 1,
                        "actual": snapshot["pending_reinspection_count"],
                    }
                )
            passed = all(bool(item["passed"]) for item in criteria)
            now = datetime.now()
            verification = {
                "passed": passed,
                "checked_at": now.isoformat(),
                "criteria": criteria,
                "observed_snapshot": snapshot,
            }
            new_status = (
                DemoActionStatus.VERIFIED.value
                if passed
                else DemoActionStatus.VERIFICATION_FAILED.value
            )
            connection.execute(
                text(
                    """
                    UPDATE demo_action_runs
                    SET action_status = :status,
                        verification_snapshot = :verification,
                        verified_at = :verified_at
                    WHERE action_id = :action_id
                    """
                ),
                {
                    "status": new_status,
                    "verification": json.dumps(verification, ensure_ascii=False),
                    "verified_at": now,
                    "action_id": action_id,
                },
            )
            remaining = int(
                connection.execute(
                    text(
                        """
                        SELECT COUNT(*) FROM demo_action_runs
                        WHERE mission_id = :mission_id
                          AND action_status NOT IN ('VERIFIED', 'REJECTED')
                        """
                    ),
                    {"mission_id": action["mission_id"]},
                ).scalar_one()
            )
            mission_status = (
                "PARTIAL"
                if not passed
                else "ACTION_PENDING"
                if remaining
                else "COMPLETED"
            )
            connection.execute(
                text(
                    """
                    UPDATE missions
                    SET mission_status = :status,
                        completed_at = CASE
                            WHEN :status IN ('COMPLETED', 'PARTIAL') THEN :now
                            ELSE NULL
                        END
                    WHERE mission_id = :mission_id
                    """
                ),
                {
                    "status": mission_status,
                    "now": now,
                    "mission_id": action["mission_id"],
                },
            )
        return self.get(action_id)

    def reset(self) -> dict[str, int]:
        """Restore seeded batch states before the general demo reset deletes data."""
        restored_batches = 0
        restored_lots = 0
        with self.engine.begin() as connection:
            rows = connection.execute(
                text(
                    "SELECT before_snapshot FROM demo_action_runs "
                    "ORDER BY action_id DESC FOR UPDATE"
                )
            ).scalars().all()
            for raw in rows:
                snapshot = self._decode_json(raw)
                if not snapshot:
                    continue
                connection.execute(
                    text(
                        "UPDATE production_batches SET quality_status = :status "
                        "WHERE production_batch_id = :batch_id"
                    ),
                    {
                        "status": snapshot["batch_quality_status"],
                        "batch_id": snapshot["production_batch_id"],
                    },
                )
                restored_batches += 1
                for lot in snapshot.get("lots", []):
                    connection.execute(
                        text(
                            "UPDATE inventory_lots SET quality_status = :status "
                            "WHERE inventory_lot_id = :lot_id"
                        ),
                        {
                            "status": lot["quality_status"],
                            "lot_id": lot["inventory_lot_id"],
                        },
                    )
                    restored_lots += 1
            deleted_inspections = int(
                connection.execute(
                    text("DELETE FROM quality_inspections WHERE notes LIKE '演示动作 %'"),
                ).rowcount
                or 0
            )
            deleted_actions = int(
                connection.execute(text("DELETE FROM demo_action_runs")).rowcount or 0
            )
        return {
            "demo_actions": deleted_actions,
            "demo_quality_inspections": deleted_inspections,
            "restored_production_batches": restored_batches,
            "restored_inventory_lots": restored_lots,
        }

    @staticmethod
    def _decode_json(value: Any) -> Any:
        return json.loads(value) if isinstance(value, str) else value

    @classmethod
    def _contains_value(cls, value: Any, expected: str) -> bool:
        if isinstance(value, dict):
            return any(cls._contains_value(item, expected) for item in value.values())
        if isinstance(value, list):
            return any(cls._contains_value(item, expected) for item in value)
        return str(value) == expected

    @staticmethod
    def _lock_action(connection: Any, action_id: int) -> dict[str, Any]:
        row = connection.execute(
            text(
                "SELECT * FROM demo_action_runs WHERE action_id = :action_id FOR UPDATE"
            ),
            {"action_id": action_id},
        ).mappings().one_or_none()
        if row is None:
            raise DemoActionNotFound("演示动作不存在")
        return dict(row)

    @staticmethod
    def _batch_snapshot(connection: Any, batch_no: str) -> dict[str, Any]:
        row = connection.execute(
            text(
                """
                SELECT pb.production_batch_id, pb.batch_no,
                       pb.quality_status AS batch_quality_status,
                       COUNT(il.inventory_lot_id) AS lot_count,
                       COALESCE(SUM(il.quality_status = 'HOLD'), 0) AS held_lot_count,
                       COALESCE(SUM(il.on_hand_qty), 0) AS total_on_hand_qty,
                       COALESCE(SUM(
                           CASE WHEN il.quality_status = 'AVAILABLE'
                                THEN GREATEST(il.on_hand_qty - il.reserved_qty, 0)
                                ELSE 0 END
                       ), 0) AS available_qty,
                       (
                           SELECT COUNT(*) FROM quality_inspections qi
                           WHERE qi.subject_type = 'PRODUCTION_BATCH'
                             AND qi.subject_reference = pb.batch_no
                             AND qi.inspection_type = 'COMPLAINT_RECHECK'
                             AND qi.result = 'PENDING'
                       ) AS pending_reinspection_count
                FROM production_batches pb
                LEFT JOIN inventory_lots il
                  ON il.production_batch_id = pb.production_batch_id
                WHERE pb.batch_no = :batch_no
                GROUP BY pb.production_batch_id
                """
            ),
            {"batch_no": batch_no},
        ).mappings().one_or_none()
        if row is None:
            raise ValueError("production batch does not exist")
        lots = connection.execute(
            text(
                """
                SELECT inventory_lot_id, lot_no, quality_status,
                       on_hand_qty, reserved_qty
                FROM inventory_lots
                WHERE production_batch_id = :batch_id
                ORDER BY inventory_lot_id
                """
            ),
            {"batch_id": row["production_batch_id"]},
        ).mappings().all()
        data = dict(row)
        data["lot_count"] = int(data["lot_count"] or 0)
        data["held_lot_count"] = int(data["held_lot_count"] or 0)
        data["pending_reinspection_count"] = int(
            data["pending_reinspection_count"] or 0
        )
        data["total_on_hand_qty"] = str(data["total_on_hand_qty"])
        data["available_qty"] = str(data["available_qty"])
        data["lots"] = [
            {
                **dict(lot),
                "on_hand_qty": str(lot["on_hand_qty"]),
                "reserved_qty": str(lot["reserved_qty"]),
            }
            for lot in lots
        ]
        return data
