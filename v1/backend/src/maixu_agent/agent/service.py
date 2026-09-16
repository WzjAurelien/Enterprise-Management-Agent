from decimal import Decimal

from maixu_agent.agent.graph import InvestigationGraph
from maixu_agent.agent.providers import AgentModelProvider
from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.agent.risk import DeterministicRiskEvaluator
from maixu_agent.domain.missions import MissionRead
from maixu_agent.infrastructure.agent_repository import AgentRepository
from maixu_agent.tools.registry import ToolRegistry


class AgentService:
    def __init__(
        self,
        provider: AgentModelProvider,
        tools: ToolRegistry,
        repository: AgentRepository,
        max_tool_retries: int = 1,
    ) -> None:
        self.provider = provider
        self.repository = repository
        self.graph = InvestigationGraph(
            provider, tools, repository, max_tool_retries=max_tool_retries
        )

    def investigate(self, mission: MissionRead) -> AgentInvestigationResult:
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
            state = self.graph.run(mission)
            portfolio = None
            risk_assessments = []
            if state["run_status"] == "EVIDENCE_READY":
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
            )
            self.repository.finish_run(
                agent_run_id=agent_run_id,
                plan_id=state.get("plan_id"),
                output_payload=result.model_dump(mode="json"),
                usage=self.provider.usage_snapshot(),
            )
            return result
        except Exception as exc:
            self.repository.fail_run(
                agent_run_id, exc, usage=self.provider.usage_snapshot()
            )
            raise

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
