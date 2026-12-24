"""install-app.sh must keep API secrets out of the (world-readable) unit file
and out of every process's arguments. docker/systemctl/id/hostname are stubbed
on PATH; all paths are redirected under tmp_path."""
import os
import stat
import subprocess

from conftest import JETSON

INSTALLER = os.path.join(JETSON, "payload", "app", "install-app.sh")

SECRETS = {
    "anthropic.key": ("ANTHROPIC_API_KEY", "fake-anthropic-value"),
    "claude-oauth.token": ("CLAUDE_CODE_OAUTH_TOKEN", "fake-oauth-value"),
    "tmdb.key": ("TMDB_API_KEY", "fake-tmdb-value"),
}


def _setup(tmp_path):
    for name in ("etc", "units", "app", "stubs"):
        (tmp_path / name).mkdir()
    calls = tmp_path / "calls.log"
    for name, body in (("docker", 'echo "docker $*" >> %s' % calls),
                       ("systemctl", "true"), ("id", "echo 0"),
                       ("hostname", "echo 10.0.0.2")):
        stub = tmp_path / "stubs" / name
        stub.write_text("#!/usr/bin/env bash\n%s\n" % body)
        stub.chmod(0o755)
    return dict(
        os.environ,
        PATH="%s:%s" % (tmp_path / "stubs", os.environ["PATH"]),
        WG_ETC=str(tmp_path / "etc"), WG_UNITS_DIR=str(tmp_path / "units"),
        WG_APP_DIR=str(tmp_path / "app"), WG_SKIP_PULL="1", APP_MEMORY="2g",
    )


def _install(env):
    proc = subprocess.run(["bash", INSTALLER], env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          universal_newlines=True)
    assert proc.returncode == 0, proc.stdout
    return proc.stdout


def _mode(path):
    return stat.S_IMODE(os.stat(str(path)).st_mode)


def test_secrets_only_in_root_only_env_file(tmp_path):
    env = _setup(tmp_path)
    for filename, (_, value) in SECRETS.items():
        path = tmp_path / "etc" / filename
        path.write_text(value + "\r\n")
        path.chmod(0o644)
    env_file = tmp_path / "etc" / "app.env"
    env_file.write_text("STALE=1\n")
    env_file.chmod(0o644)

    out = _install(env)
    unit = (tmp_path / "units" / "wikigardener-app.service").read_text()
    calls = (tmp_path / "calls.log").read_text()
    for filename, (var, value) in SECRETS.items():
        assert value not in unit + calls + out
        assert var not in unit
        assert _mode(tmp_path / "etc" / filename) == 0o600
    assert "--env-file %s " % env_file in unit
    assert env_file.read_text() == "".join(
        "%s=%s\n" % pair for pair in SECRETS.values())
    assert _mode(env_file) == 0o600

    first = (unit, env_file.read_text())
    _install(env)
    assert first == ((tmp_path / "units" / "wikigardener-app.service").read_text(),
                     env_file.read_text())


def test_missing_keys_give_empty_values_and_rotation_is_picked_up(tmp_path):
    env = _setup(tmp_path)
    env_file = tmp_path / "etc" / "app.env"
    _install(env)
    assert env_file.read_text() == "".join(
        "%s=\n" % var for var, _ in SECRETS.values())
    assert _mode(env_file) == 0o600

    (tmp_path / "etc" / "tmdb.key").write_text("fake-rotated-value\n")
    _install(env)
    assert "TMDB_API_KEY=fake-rotated-value\n" in env_file.read_text()
