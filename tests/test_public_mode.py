"""Public (read-only) demo mode: no request can ever reach the shell."""

import subprocess

import pytest

from wattwindow import carbon, config, db, meteomatics, ml_forecaster, scheduler, telemetry

MESSAGE = "This public demo does not run commands. Install WattWindow to schedule real jobs."


@pytest.fixture(scope="module")
def model_dir(tmp_path_factory):
    path = tmp_path_factory.mktemp("models-public")
    ml_forecaster.train_and_save(path)
    return path


@pytest.fixture
def public(tmp_path, model_dir, monkeypatch):
    monkeypatch.setenv("WATTWINDOW_PUBLIC", "1")
    monkeypatch.setenv("WATTWINDOW_DB_PATH", str(tmp_path / "public.db"))
    monkeypatch.setenv("WATTWINDOW_MODEL_DIR", str(model_dir))
    monkeypatch.setenv("WATTWINDOW_CORS_ORIGINS", "")
    monkeypatch.setenv("METEOMATICS_USER", "")
    monkeypatch.setenv("METEOMATICS_PASS", "")
    monkeypatch.setenv("WATTWINDOW_DISABLE_OPEN_METEO", "1")

    def offline(*args):
        raise carbon.WeatherUnavailable("offline in tests")

    monkeypatch.setattr(carbon.live, "_weather", offline)

    calls = []

    def forbidden(name):
        def boom(*args, **kwargs):
            calls.append(name)
            raise AssertionError(f"{name} must never be called in public mode")
        return boom

    # Anything that could execute a command, or start background work, explodes if touched.
    monkeypatch.setattr(subprocess, "Popen", forbidden("subprocess.Popen"))
    monkeypatch.setattr(subprocess, "run", forbidden("subprocess.run"))
    monkeypatch.setattr(telemetry.subprocess, "Popen", forbidden("telemetry.subprocess.Popen"))
    monkeypatch.setattr(telemetry, "run_with_telemetry", forbidden("telemetry.run_with_telemetry"))
    monkeypatch.setattr(scheduler.telemetry, "run_with_telemetry", forbidden("scheduler.telemetry"))
    monkeypatch.setattr(scheduler.JobWorker, "start", forbidden("JobWorker.start"))
    monkeypatch.setattr(carbon.refresh.Refresher, "start", forbidden("Refresher.start"))
    meteomatics.clear_cache()
    yield calls
    meteomatics.clear_cache()


@pytest.fixture
def client(public):
    from fastapi.testclient import TestClient

    from wattwindow.api.server import app

    with TestClient(app) as c:
        yield c


def test_post_jobs_is_forbidden_and_never_runs_anything(client, public):
    r = client.post("/api/jobs", json={"command": "echo pwned", "deadline_hours": 1})
    assert r.status_code == 403
    assert r.json() == {"detail": MESSAGE}
    # Even a malformed body is refused before validation, never a 422.
    r = client.post("/api/jobs", json={"nope": True})
    assert r.status_code == 403
    for method in ("put", "patch", "delete"):
        assert getattr(client, method)("/api/jobs").status_code == 403
    assert public == []
    assert db.list_jobs() == []


def test_handler_refuses_even_without_the_middleware(public, monkeypatch):
    from wattwindow.api import server
    from fastapi import HTTPException

    body = server.JobCreate(command="echo pwned", deadline_hours=1)
    with pytest.raises(HTTPException) as exc:
        server.create_job(body)
    assert exc.value.status_code == 403 and exc.value.detail == MESSAGE
    assert public == []


def test_scheduler_paths_refuse_in_public_mode(public):
    db.init_db()
    with pytest.raises(config.PublicModeError):
        scheduler.schedule_and_maybe_run("echo pwned", "2030-01-01T00:00:00Z", fast_forward=True)
    with pytest.raises(config.PublicModeError):
        scheduler.schedule_job("echo pwned", "2030-01-01T00:00:00Z", 29.69, -95.88)
    with pytest.raises(config.PublicModeError):
        scheduler.execute_job("any-id")
    with pytest.raises(config.PublicModeError):
        scheduler.JobWorker().run_due_jobs_once()
    assert db.list_jobs() == []
    assert public == []


def test_real_telemetry_and_worker_refuse_in_public_mode(monkeypatch):
    monkeypatch.setenv("WATTWINDOW_PUBLIC", "1")

    def boom(*a, **k):
        raise AssertionError("subprocess reached")

    monkeypatch.setattr(telemetry.subprocess, "Popen", boom)
    monkeypatch.setattr(telemetry.subprocess, "run", boom)
    with pytest.raises(config.PublicModeError):
        telemetry.run_with_telemetry("echo pwned")
    worker = scheduler.JobWorker()
    with pytest.raises(config.PublicModeError):
        worker.start()
    assert not worker.alive


def test_worker_and_refresher_not_started(client, public):
    from wattwindow.api.server import app

    assert app.state.worker is None
    assert app.state.refresher is None
    body = client.get("/api/health").json()
    assert body["worker_alive"] is False
    assert public == []


def test_gets_keep_their_shapes(client, public):
    r = client.get("/api/health")
    assert r.status_code == 200
    health = r.json()
    for key in ("status", "version", "worker_alive", "db_path", "model", "fallback_model",
                "meteomatics_configured"):
        assert key in health
    assert health["status"] == "ok"

    r = client.get("/api/forecast", params={"lat": 29.69, "lon": -95.88})
    assert r.status_code == 200
    fc = r.json()
    assert len(fc["slots"]) == 96
    assert "optimal_window" in fc and "meta" in fc

    assert client.get("/api/jobs").json() == []
    assert client.get("/api/jobs/missing").status_code == 404

    r = client.get("/api/impact-summary")
    assert r.status_code == 200
    summary = r.json()
    assert summary["total_jobs"] == 0
    for key in ("completed_jobs", "total_wh", "saved_gco2_total", "avg_percent_reduction",
                "verified_jobs", "verified_saved_gco2_total"):
        assert key in summary
    assert public == []


def test_public_cors_origins(monkeypatch):
    monkeypatch.setenv("WATTWINDOW_PUBLIC", "1")
    monkeypatch.setenv("WATTWINDOW_CORS_ORIGINS", "")
    assert config.get_cors_origins() == ["https://wattwindow-one.vercel.app"]
    monkeypatch.setenv("WATTWINDOW_CORS_ORIGINS", "https://a.example, https://b.example")
    assert config.get_cors_origins() == ["https://a.example", "https://b.example"]
    monkeypatch.setenv("WATTWINDOW_PUBLIC", "0")
    monkeypatch.setenv("WATTWINDOW_CORS_ORIGINS", "")
    assert config.get_cors_origins() == list(config.DEFAULT_CORS_ORIGINS)
