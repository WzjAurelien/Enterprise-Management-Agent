USE maixu_food;

CREATE TABLE conversation_sessions (
    conversation_session_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    session_no VARCHAR(50) NOT NULL UNIQUE,
    title VARCHAR(255) NOT NULL,
    session_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    turn_count INT UNSIGNED NOT NULL DEFAULT 0,
    rolling_summary TEXT NULL,
    active_entities JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_conversation_session_status
        CHECK (session_status IN ('ACTIVE', 'CLOSED'))
) ENGINE=InnoDB;

CREATE TABLE conversation_messages (
    conversation_message_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    conversation_session_id BIGINT UNSIGNED NOT NULL,
    turn_no INT UNSIGNED NOT NULL,
    message_role VARCHAR(20) NOT NULL,
    content TEXT NOT NULL,
    mission_id BIGINT UNSIGNED NULL,
    evidence_refs JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_conversation_turn_role (
        conversation_session_id, turn_no, message_role
    ),
    KEY idx_conversation_messages_recent (
        conversation_session_id, conversation_message_id
    ),
    CONSTRAINT fk_conversation_message_session
        FOREIGN KEY (conversation_session_id)
        REFERENCES conversation_sessions(conversation_session_id),
    CONSTRAINT fk_conversation_message_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_conversation_message_role
        CHECK (message_role IN ('USER', 'ASSISTANT'))
) ENGINE=InnoDB;
