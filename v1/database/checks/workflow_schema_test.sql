USE maixu_food;

SELECT 'workflow_table_count' AS check_name, COUNT(*) AS result
FROM information_schema.tables
WHERE table_schema = 'maixu_food'
  AND table_type = 'BASE TABLE'
  AND table_name IN (
      'missions',
      'mission_anomaly_links',
      'mission_plans',
      'mission_plan_steps',
      'agent_runs',
      'tool_invocations',
      'tool_evidence',
      'policy_decisions',
      'mission_action_links',
      'mission_artifacts',
      'verification_results',
      'agent_audit_events'
  );

SELECT 'workflow_foreign_key_count' AS check_name, COUNT(*) AS result
FROM information_schema.referential_constraints
WHERE constraint_schema = 'maixu_food'
  AND table_name IN (
      'mission_anomaly_links',
      'mission_plans',
      'mission_plan_steps',
      'agent_runs',
      'tool_invocations',
      'tool_evidence',
      'policy_decisions',
      'mission_action_links',
      'mission_artifacts',
      'verification_results',
      'agent_audit_events'
  );

SELECT 'mission_required_json_columns' AS check_name, COUNT(*) AS result
FROM information_schema.columns
WHERE table_schema = 'maixu_food'
  AND table_name = 'missions'
  AND column_name IN ('objective', 'constraints_json', 'success_criteria')
  AND data_type = 'json';

SELECT 'plan_tool_contract_columns' AS check_name, COUNT(*) AS result
FROM information_schema.columns
WHERE table_schema = 'maixu_food'
  AND table_name = 'mission_plan_steps'
  AND column_name IN ('tool_name', 'tool_input');

SELECT 'conversation_table_count' AS check_name, COUNT(*) AS result
FROM information_schema.tables
WHERE table_schema = 'maixu_food'
  AND table_type = 'BASE TABLE'
  AND table_name IN ('conversation_sessions', 'conversation_messages');

SELECT 'conversation_foreign_key_count' AS check_name, COUNT(*) AS result
FROM information_schema.referential_constraints
WHERE constraint_schema = 'maixu_food'
  AND table_name = 'conversation_messages';

SELECT 'incremental_monitoring_columns' AS check_name, COUNT(*) AS result
FROM information_schema.columns
WHERE table_schema = 'maixu_food'
  AND table_name = 'monitoring_jobs'
  AND column_name IN (
      'last_anomaly_fingerprint',
      'last_anomaly_count',
      'consecutive_skips'
  );

SELECT 'monitoring_run_table_count' AS check_name, COUNT(*) AS result
FROM information_schema.tables
WHERE table_schema = 'maixu_food'
  AND table_name = 'monitoring_runs';
