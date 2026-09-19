from decimal import Decimal

from maixu_agent.agent.graph import InvestigationGraph
from maixu_agent.agent.providers import AgentModelProvider
from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.agent.risk import DeterministicRiskEvaluator
from maixu_agent.domain.decisioning import (
    CandidateSolution,
    ProposedAction,
    ProposedActionType,
    SolutionPortfolio,
    SolutionRiskAssessment,
)
from maixu_agent.domain.missions import MissionRead
from maixu_agent.infrastructure.agent_repository import AgentRepository
from maixu_agent.infrastructure.runtime_repository import MissionCancelled
from maixu_agent.tools.registry import ToolRegistry


class AgentService:
    def __init__(
        self,
        provider: AgentModelProvider,
        tools: ToolRegistry,
        repository: AgentRepository,
        max_tool_retries: int = 1,
        investigation_timeout_seconds: float = 300,
    ) -> None:
        self.provider = provider
        self.repository = repository
        self.investigation_timeout_seconds = investigation_timeout_seconds
        self.graph = InvestigationGraph(
            provider,
            tools,
            repository,
            max_tool_retries=max_tool_retries,
            max_elapsed_seconds=investigation_timeout_seconds,
        )

    def investigate(self, mission: MissionRead) -> AgentInvestigationResult:
        # 整次调查的模型调用总预算。与图内的 max_elapsed_seconds 用同一个值，
        # 避免"图允许跑 300 秒、provider 却因 150 秒截止提前抛错"的不一致。
        set_deadline = getattr(self.provider, "set_deadline_seconds", None)
        if callable(set_deadline):
            set_deadline(self.investigation_timeout_seconds)
        agent_run_id = self.repository.start_run(
            mission_id=mission.mission_id,
            provider_name=self.provider.provider_name,
            model_name=self.provider.model_name,
            input_payload={
                "mission_no": mission.mission_no,
                "source_text": mission.source_text,
            },
        )
        try:
            state = self.graph.run(mission, agent_run_id=agent_run_id)
            portfolio = None
            risk_assessments = []
            solution_error: str | None = None
            goal_spec = state["goal_spec"]
            # 只有需要方案的问题才生成方案。
            #
            # 真实现象：以前无条件走这一步，于是客户问
            # "B-DAN-20260820-A 批次的三条投诉会影响哪些客户和库存？" 这种查证类问题时，
            # 也会被附上一套"优先形成高风险事项处置草案"——客户要先知道影响了什么，
            # 才谈得上要不要处置。为查证类问题生成方案不只是多余，还会把回答的重心带偏。
            if state["run_status"] == "EVIDENCE_READY" and goal_spec.needs_solution:
                # 方案生成是整条链路的最后一步，也是唯一不影响事实性结论的模型调用。
                # 它失败时绝不能连累已经完成的工具调用与证据——真实现象：
                # 模型多写一个字段（extra_forbidden）就让 10 次调用、6 次工具取证全部作废。
                # 因此这里降级为确定性的只读备选方案，仍然完整交付证据与风险分级。
                try:
                    self._progress(
                        mission.mission_id,
                        phase="SOLUTIONS",
                        title="正在生成候选处理方案",
                        status="RUNNING",
                        summary="基于已验证证据比较不同处理路径，不执行任何业务写操作。",
                    )
                    portfolio = self.provider.propose_solutions(
                        mission,
                        state["goal_spec"],
                        state["observations"],
                        state["answer"],
                    )
                    self._validate_solution_evidence(portfolio, state["observations"])
                    evaluator = DeterministicRiskEvaluator()
                    confidence = Decimal(str(state["validation"].evidence_coverage))
                    risk_assessments = [
                        evaluator.evaluate(candidate, confidence)
                        for candidate in portfolio.candidates
                    ]
                    self.repository.save_decision_package(
                        mission.mission_id, portfolio, risk_assessments
                    )
                    self._progress(
                        mission.mission_id,
                        phase="RISK_REVIEW",
                        title="方案与风险审查完成",
                        status="COMPLETED",
                        summary=(
                            f"已形成 {len(portfolio.candidates)} 个候选方案并完成风险分级。"
                        ),
                        details={
                            "solution_count": len(portfolio.candidates),
                            "approval_required": sum(
                                item.decision.value != "DRAFT_ONLY"
                                for item in risk_assessments
                            ),
                        },
                    )
                except Exception as exc:  # noqa: BLE001 - 降级而非失败
                    solution_error = f"{type(exc).__name__}: {exc}"[:1000]
                    portfolio = self._build_fallback_portfolio(state["observations"])
                    evaluator = DeterministicRiskEvaluator()
                    confidence = Decimal(str(state["validation"].evidence_coverage))
                    risk_assessments = [
                        evaluator.evaluate(candidate, confidence)
                        for candidate in portfolio.candidates
                    ]
                    self.repository.save_decision_package(
                        mission.mission_id, portfolio, risk_assessments
                    )
                    self._progress(
                        mission.mission_id,
                        phase="SOLUTIONS",
                        title="候选方案已使用确定性降级",
                        status="PARTIAL",
                        summary=(
                            "模型方案格式不可用，已基于证据生成两套只读备选方案并完成风险分级。"
                        ),
                        details={"solution_count": len(portfolio.candidates)},
                    )
            elif state["run_status"] == "EVIDENCE_READY":
                self._progress(
                    mission.mission_id,
                    phase="SOLUTIONS",
                    title="本次无需生成候选方案",
                    status="SKIPPED",
                    summary=goal_spec.solution_reason,
                    details={
                        "question_type": goal_spec.question_type.value,
                        "solution_requirement": goal_spec.solution_requirement.value,
                    },
                )
            result = AgentInvestigationResult(
                mission_no=mission.mission_no,
                run_status=state["run_status"],
                agent_mode=self.provider.agent_mode,
                provider_name=self.provider.provider_name,
                model_name=self.provider.model_name,
                plan_version=state["plan_version"],
                goal_spec=state["goal_spec"],
                plan=state["plan"],
                observations=state["observations"],
                validation=state["validation"],
                answer=state["answer"],
                solution_portfolio=portfolio,
                risk_assessments=risk_assessments,
                solution_portfolio_error=solution_error,
            )
            self.repository.finish_run(
                agent_run_id=agent_run_id,
                plan_id=state.get("plan_id"),
                output_payload=result.model_dump(mode="json"),
                usage=self.provider.usage_snapshot(),
                mission_status=self._terminal_status(state, portfolio, risk_assessments),
            )
            usage = self.provider.usage_snapshot()
            save_eval = getattr(self.repository, "save_eval", None)
            if callable(save_eval):
                save_eval(
                    mission_id=mission.mission_id,
                    agent_run_id=agent_run_id,
                    task_success=state["run_status"] == "EVIDENCE_READY",
                    evidence_coverage=state["validation"].evidence_coverage,
                    unsupported_claim_count=len(state["validation"].missing_items),
                    tool_repeat_rate=0.0,
                    plan_alignment_rate=self._plan_alignment(state),
                    fallback_used=solution_error is not None,
                    model_call_count=usage.model_call_count,
                    total_latency_ms=usage.model_latency_ms,
                    token_count=usage.input_tokens + usage.output_tokens,
                    terminal_reason=state["run_status"],
                )
            self._progress(
                mission.mission_id,
                phase="DELIVER",
                title="调查结果已交付",
                status="COMPLETED",
                summary=(
                    "最终回答、证据、候选方案与风险结果均已保存。"
                    if portfolio is not None
                    else "最终回答与证据已保存；本次未生成候选方案或风险审批项。"
                ),
            )
            return result
        except MissionCancelled:
            self.repository.cancel_run(agent_run_id)
            raise
        except Exception as exc:
            self.repository.fail_run(
                agent_run_id, exc, usage=self.provider.usage_snapshot()
            )
            raise

    @staticmethod
    def _plan_alignment(state) -> float:
        observations = state.get("observations", [])
        if not observations:
            return 0.0
        planned = {step.step_key for step in state["plan"].steps if step.tool_name}
        aligned = sum(1 for item in observations if item.step_key in planned)
        return aligned / len(observations)

    def _progress(self, mission_id: int, **event) -> None:
        recorder = getattr(self.repository, "record_progress", None)
        if callable(recorder):
            recorder(mission_id, **event)

    def _terminal_status(
        self,
        state: dict,
        portfolio: SolutionPortfolio | None,
        risk_assessments: list[SolutionRiskAssessment],
    ) -> str:
        """决定任务的终态。

        规则：只有**推荐方案确实需要人工审批**时才是 ACTION_PENDING，否则是 COMPLETED。

        为什么不能一律置为 ACTION_PENDING：只读巡检（如定时巡查触发的经营体检）
        没有任何需要批准的业务动作，却也被标成"待审批"，导致看板"等你批准"被灌水，
        客户点进去发现没有可批的东西。审批信号必须来自风险门控，而不是"调查成功了"。
        """
        if state["run_status"] != "EVIDENCE_READY":
            return "PARTIAL"
        if portfolio is None:
            # 方案生成降级：没有可审批的对象，按已完成交付
            return "COMPLETED"
        by_key = {item.solution_key: item for item in risk_assessments}
        recommended = by_key.get(portfolio.recommended_solution_key)
        if recommended is None:
            return "COMPLETED"
        return (
            "ACTION_PENDING"
            if recommended.decision.value != "DRAFT_ONLY"
            else "COMPLETED"
        )

    def _validate_solution_evidence(self, portfolio, observations) -> None:
        available = {
            str(evidence["evidence_no"])
            for observation in observations
            for evidence in observation.output.get("evidence", [])
        }
        for candidate in portfolio.candidates:
            for action in candidate.actions:
                unknown = set(action.evidence_numbers) - available
                if unknown:
                    raise ValueError(
                        "Candidate solution cited unknown evidence: "
                        f"{', '.join(sorted(unknown))}"
                    )

    def _build_fallback_portfolio(self, observations) -> SolutionPortfolio:
        domain_by_tool = {
            "find_customer_orders": "ORDER",
            "get_order_fulfillment_risk": "ORDER",
            "get_inventory_availability": "INVENTORY",
            "get_expiring_inventory": "INVENTORY",
            "calculate_production_requirements": "SUPPLY_CHAIN",
            "get_purchase_arrival_risk": "SUPPLY_CHAIN",
            "get_customer_credit_exposure": "FINANCE",
            "get_quality_batch_risk": "QUALITY",
            "get_quality_batch_impact": "QUALITY",
            "get_sales_trend": "SALES",
            "get_logistics_delay_risk": "LOGISTICS",
        }
        action_type_by_domain = {
            "ORDER": ProposedActionType.PARTIAL_FULFILLMENT_DRAFT,
            "INVENTORY": ProposedActionType.PRIORITIZE_EXPIRING_STOCK,
            "SUPPLY_CHAIN": ProposedActionType.PRODUCTION_PLAN_DRAFT,
            "LOGISTICS": ProposedActionType.CUSTOMER_NOTIFICATION_DRAFT,
            "FINANCE": ProposedActionType.REQUEST_PAYMENT,
            "QUALITY": ProposedActionType.QUALITY_REINSPECTION_DRAFT,
            "SALES": ProposedActionType.REVIEW_ONLY,
        }
        owner_by_domain = {
            "ORDER": "销售运营负责人",
            "INVENTORY": "仓储负责人",
            "SUPPLY_CHAIN": "采购与生产计划负责人",
            "LOGISTICS": "物流负责人",
            "FINANCE": "财务与客户经理",
            "QUALITY": "质量负责人",
            "SALES": "销售负责人",
        }
        deliverable_by_domain = {
            "ORDER": "分批交付顺序、可交数量和客户沟通草案",
            "INVENTORY": "批次级优先消耗、调拨或冻结清单",
            "SUPPLY_CHAIN": "缺口物料、补采数量和排产调整草案",
            "LOGISTICS": "延误订单清单、预计发运时间和客户通知草案",
            "FINANCE": "逾期应收催收清单和信用控制建议",
            "QUALITY": "受影响批次、库存、客户和复检范围清单",
            "SALES": "异常客户或商品的销售跟进清单",
        }
        completion_by_domain = {
            "ORDER": "每个订单已列明可交数量、缺口、承诺日期和需确认人",
            "INVENTORY": "每个批次已列明库存数量、到期日、处置顺序和审批状态",
            "SUPPLY_CHAIN": "每项物料已列明需求量、现有量、缺口、到货或排产日期",
            "LOGISTICS": "每个延误订单已列明责任人、预计发运时间和通知状态",
            "FINANCE": "每个客户已列明逾期金额、信用敞口、跟进人和下一次回款节点",
            "QUALITY": "受影响批次、库存和客户范围已确认，复检项目与放行条件已列明",
            "SALES": "异常变化已落实到具体客户或商品，并明确下一步跟进动作",
        }

        evidence_items = []
        for observation in observations:
            records = observation.output.get(
                "records", observation.output.get("lines", [])
            )
            evidence_list = observation.output.get("evidence", [])
            for index, evidence in enumerate(evidence_list):
                record = records[index] if index < len(records) else {}
                domain = str(
                    record.get("domain")
                    or domain_by_tool.get(observation.tool_name, "OPERATIONS")
                ).upper()
                evidence_items.append(
                    {
                        "record": record,
                        "domain": domain,
                        "evidence_no": str(evidence["evidence_no"]),
                        "severity": str(record.get("severity") or "MEDIUM").upper(),
                    }
                )

        if not evidence_items:
            raise ValueError("Cannot build fallback solutions without evidence")

        severity_rank = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}
        evidence_items.sort(
            key=lambda item: severity_rank.get(str(item["severity"]), 4)
        )
        priority_items = evidence_items[:3]

        def entity_label(record) -> str:
            value = (
                record.get("entity_id")
                or record.get("order_no")
                or record.get("production_batch_no")
                or record.get("lot_no")
                or record.get("customer_code")
                or record.get("item_code")
            )
            return str(value or "该异常对象")

        direct_actions = []
        verification_actions = []
        for item in priority_items:
            record = item["record"]
            domain = str(item["domain"])
            evidence_no = str(item["evidence_no"])
            entity = entity_label(record)
            issue = str(record.get("title") or f"{domain}经营异常")
            fact = str(record.get("description") or issue)
            owner = owner_by_domain.get(domain, "经营负责人")
            deliverable = deliverable_by_domain.get(domain, "可审批的异常处理清单")
            completion = completion_by_domain.get(
                domain, "异常对象、影响范围、负责人、时限和审批状态均已列明"
            )
            urgency = "2小时内" if item["severity"] in {"CRITICAL", "HIGH"} else "今日内"

            direct_actions.append(
                ProposedAction(
                    action_type=action_type_by_domain.get(
                        domain, ProposedActionType.REVIEW_ONLY
                    ),
                    title=f"为 {entity} 形成{deliverable}",
                    description=(
                        f"针对“{issue}”，依据数据库记录“{fact}”，整理{deliverable}；"
                        "在负责人确认和风险审批前不修改业务数据。"
                    )[:1000],
                    expected_effect=f"把 {entity} 的风险转成可分工、可审批、可跟踪的处理步骤。",
                    owner_role=owner,
                    time_window=urgency,
                    completion_criteria=completion,
                    evidence_numbers=[evidence_no],
                )
            )
            verification_actions.append(
                ProposedAction(
                    action_type=ProposedActionType.REVIEW_ONLY,
                    title=f"补齐 {entity} 的处置前确认信息",
                    description=(
                        f"由{owner}围绕“{issue}”复核数据库口径与影响范围，"
                        f"记录冲突项和缺失项，再决定是否生成{deliverable}。"
                    )[:1000],
                    expected_effect=f"降低对 {entity} 采取错误处置的风险。",
                    owner_role=owner,
                    time_window="今日内",
                    completion_criteria=(
                        f"{completion}；同时列出仍缺失的数据和无法确认的事项"
                    )[:1000],
                    evidence_numbers=[evidence_no],
                )
            )

        evidence_scope = "、".join(
            entity_label(item["record"]) for item in priority_items
        )
        return SolutionPortfolio(
            candidates=[
                CandidateSolution(
                    solution_key="priority_action_drafts",
                    title="优先形成高风险事项处置草案",
                    summary=(
                        f"先处理 {evidence_scope}，按风险顺序形成具体业务草案并提交审批。"
                    ),
                    actions=direct_actions,
                    advantages=["立即给出责任人和交付物", "按风险排序推进", "每一步绑定数据库证据"],
                    tradeoffs=["仍需负责人确认", "涉及业务变更的步骤必须审批后执行"],
                ),
                CandidateSolution(
                    solution_key="verify_before_action",
                    title="先补齐关键数据再决定处置",
                    summary=(
                        f"先复核 {evidence_scope} 的口径和影响范围，数据确认后再形成业务草案。"
                    ),
                    actions=verification_actions,
                    advantages=["误判风险更低", "适合数据仍有缺口的场景", "全程只读可追溯"],
                    tradeoffs=["处理速度较慢", "可能延后客户沟通或内部安排"],
                ),
            ],
            recommended_solution_key="priority_action_drafts",
            recommendation_reason=(
                "现有异常均已绑定数据库证据，可以先把高风险事项转换为明确的责任、时限和完成标准；"
                "所有内容仍是只读草案，业务变更必须经过人工确认和审批。"
            ),
        )
