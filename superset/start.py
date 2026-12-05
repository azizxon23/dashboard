"""Create local credentials once and launch the dashboard."""
import os
from pathlib import Path
from secrets import token_hex
import subprocess

folder = Path(__file__).resolve().parent
env = folder / ".env"
keys = ("SUPERSET_SECRET_KEY", "POSTGRES_PASSWORD", "DASHBOARD_ADMIN_PASSWORD",
        "WEATHER_READER_PASSWORD")
fd = os.open(env, os.O_RDWR | os.O_CREAT, 0o600)
with os.fdopen(fd, "r+") as credentials:
    content = credentials.read()
    existing = {line.split("=", 1)[0] for line in content.splitlines() if "=" in line}
    missing = [key for key in keys if key not in existing]
    if missing and content and not content.endswith("\n"):
        credentials.write("\n")
    for key in missing:
        credentials.write(key + "=" + token_hex(24) + "\n")
subprocess.run(["docker", "compose", "up", "-d", "--build"], cwd=folder, check=True)
