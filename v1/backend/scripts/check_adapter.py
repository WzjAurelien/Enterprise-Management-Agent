#!/usr/bin/env python3
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from maixu_agent.adapters.validator import validate_adapter
from maixu_agent.infrastructure.database import get_engine


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Validate the configured enterprise adapter contracts."
    )
    parser.parse_args()
    result = validate_adapter(get_engine())
    print(json.dumps(result.model_dump(mode="json"), ensure_ascii=False, indent=2))
    raise SystemExit(0 if result.ready else 2)


if __name__ == "__main__":
    main()
