# Maixu Agent Backend

Python 3.12 backend for the evidence-grounded operations Agent.

## Local setup

The virtual environment is isolated under `v1/.venv` and reads database credentials from `v1/.env`.

```bash
cd v1
/opt/homebrew/bin/python3.12 -m venv .venv
./.venv/bin/pip install -e './backend[dev]'
./.venv/bin/pytest backend
./.venv/bin/python backend/scripts/smoke_backend.py
./.venv/bin/python backend/scripts/smoke_tools.py
./.venv/bin/uvicorn maixu_agent.api.main:app --app-dir backend/src --reload
```

The current backend provides:

- `GET /health`;
- `GET /api/v1/meta/capabilities`;
- `GET /api/v1/dashboard/summary`;
- `GET /api/v1/metrics/model-usage`;
- `POST /api/v1/missions`;
- `GET /api/v1/missions`;
- `GET /api/v1/missions/{mission_no}`;
- `GET /api/v1/missions/{mission_no}/result`;
- `GET /api/v1/missions/{mission_no}/timeline`;
- `GET /api/v1/missions/{mission_no}/evidence`;
- `POST /api/v1/missions/{mission_no}/tools/order-fulfillment-risk`;
- `POST /api/v1/missions/{mission_no}/run-investigation`;
- `POST /api/v1/missions/{mission_no}/run-investigation-async`;
- `POST /api/v1/missions/{mission_no}/tools/operating-scan`;
- `POST /api/v1/missions/{mission_no}/tools/sales-trend`;
- `POST /api/v1/missions/{mission_no}/tools/logistics-delay-risk`;
- `POST /api/v1/missions/{mission_no}/tools/quality-batch-impact`;
- `POST /api/v1/assistant/operating-scan`;
- `POST /api/v1/assistant/ask`;
- `POST /api/v1/assistant/ask-async`;
- `GET /api/v1/assistant/sessions`;
- `GET /api/v1/assistant/sessions/{session_id}`;
- `GET|PUT /api/v1/monitoring/operating-scan`;
- `POST /api/v1/monitoring/operating-scan/run-now`;
- `GET /api/v1/monitoring/operating-scan/runs`;
- `GET /api/v1/metrics/model-usage`.

The frontend contract, purpose of every endpoint, polling flow, pagination, tool routes, and error format are documented in [`v1/README.md` section 11](../README.md#11-前端api说明). Browser clients should use `ask-async`, poll the returned mission URL, then load `result`, `timeline`, and `evidence`. Existing synchronous endpoints remain available for CLI compatibility.

The controlled tool registry currently contains:

- `get_order_fulfillment_risk`;
- `get_inventory_availability`;
- `get_expiring_inventory`;
- `calculate_production_requirements`;
- `get_purchase_arrival_risk`;
- `get_customer_credit_exposure`;
- `get_quality_batch_risk`;
- `get_quality_batch_impact`;
- `scan_operating_anomalies`;
- `get_sales_trend`;
- `get_logistics_delay_risk`.

The order-risk tool reads the standard view, persists the invocation, and stores one hashed evidence record per returned order line.

`run-investigation` executes a controlled E-PAV LangGraph loop: understand, create and validate an initial plan, select one next action, call one registered tool, observe its result, and then choose another tool, replan, or finish. Runtime tool steps are appended to the persisted plan for audit. The executor enforces a six-call budget, rejects duplicate tool/input pairs and unknown evidence citations, and deterministically renders factual records; the model supplies tool choices, proposed actions, and follow-up questions.

`assistant/operating-scan` creates a read-only monitoring mission and asks the Agent to proactively inspect multiple operating domains. A domain with no returned evidence is reported as a data gap, not as an anomaly. The default local provider remains explicitly marked `FIXTURE`; configure DeepSeek or another OpenAI-compatible endpoint before evaluating LLM capability.

The persistent scheduler defaults to disabled, a 60-minute interval, and a one-day lookback. Each scheduled run executes the deterministic SQL anomaly scan before invoking a model. Empty results return `SKIPPED_NO_ANOMALIES`; an unchanged anomaly fingerprint returns `SKIPPED_UNCHANGED`. Both paths record an auditable monitoring run and make no model call.

After an evidence-ready investigation, the provider returns two to five candidate solutions. The service rejects unknown evidence references and uses a deterministic evaluator to assign L0-L3 risk and `DRAFT_ONLY`, `REQUIRE_APPROVAL`, or `REQUIRE_DUAL_APPROVAL`. These are review results only; no business action is executed in the current version.

`assistant/ask` is the conversational entry point. Omit `session_id` on the first turn and reuse the returned value for follow-up questions. Recent messages help resolve references such as “that customer”, but they are never treated as current business facts; each turn must obtain fresh database evidence. Session messages persist their linked mission and evidence numbers for audit.

## DeepSeek

The project uses the current official DeepSeek API endpoint and API model name `deepseek-flash`, currently served by DeepSeek-V4.1-Flash. Configure the key without placing it in shell history:

```bash
cd v1
./scripts/configure-deepseek.sh
```

The script writes the key only to ignored local file `v1/.env` with permission mode `600`. Restart Uvicorn after configuration. Never commit or paste the key into source files, task messages, or logs.
