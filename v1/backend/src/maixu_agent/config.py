from functools import lru_cache
from pathlib import Path
from decimal import Decimal
from urllib.parse import quote_plus

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


PROJECT_ROOT = Path(__file__).resolve().parents[3]
ENV_FILE = PROJECT_ROOT / ".env"


class Settings(BaseSettings):
    app_name: str = "Maixu Operations Agent"
    app_environment: str = "development"
    mysql_host: str = "127.0.0.1"
    mysql_port: int = 3306
    mysql_database: str = "maixu_food"
    mysql_app_user: str = "maixu_app"
    mysql_app_password: SecretStr
    agent_provider: str = "fixture"
    llm_base_url: str = "https://api.deepseek.com"
    llm_api_key: SecretStr | None = None
    llm_model: str = "deepseek-flash"
    llm_input_cost_per_million: Decimal | None = None
    llm_output_cost_per_million: Decimal | None = None
    # 单次结构化调用的重试次数（传输层断连 + 5xx/429），退避指数增长并带抖动。
    # 实测：一次调用可能连续多次遇到 SSL EOF，2 次重试不够，默认放宽到 4 次。
    llm_max_retries: int = 4
    # Prevent one verbose structured response from consuming the whole task budget.
    llm_max_output_tokens: int = 5000
    monitor_scan_enabled: bool = False
    monitor_scan_interval_minutes: int = 60
    monitor_scan_lookback_days: int = 1
    tool_max_retries: int = 1
    agent_execution_mode: str = "background"
    agent_job_lease_seconds: int = 240
    agent_model_call_timeout_seconds: int = 55
    demo_sandbox_enabled: bool = True
    # Human-reviewed, read-only Agent memory. Never point this at enterprise data.
    agent_memory_file: Path = PROJECT_ROOT / "config" / "agent_memory.toml"
    # Automatically accumulated cases live in a separate Agent-owned file,
    # never in the enterprise business database.
    agent_case_memory_file: Path = PROJECT_ROOT / "agent-data" / "case_memory.sqlite3"
    agent_case_memory_limit: int = 3
    agent_case_memory_min_similarity: float = 0.22
    cors_allowed_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,"
        "http://localhost:5173,http://127.0.0.1:5173"
    )

    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def database_url(self) -> str:
        password = quote_plus(self.mysql_app_password.get_secret_value())
        return (
            f"mysql+pymysql://{self.mysql_app_user}:{password}"
            f"@{self.mysql_host}:{self.mysql_port}/{self.mysql_database}"
            "?charset=utf8mb4"
        )

    @property
    def cors_origins(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.cors_allowed_origins.split(",")
            if origin.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    return Settings()
