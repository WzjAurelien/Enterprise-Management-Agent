USE maixu_food;

ALTER TABLE mission_plan_steps
    ADD COLUMN tool_name VARCHAR(100) NULL AFTER description,
    ADD COLUMN tool_input JSON NULL AFTER tool_name;

CREATE INDEX idx_plan_step_tool
    ON mission_plan_steps (tool_name, step_status);
