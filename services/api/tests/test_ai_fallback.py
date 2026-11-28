"""Fallback chain: primary (short timeout, no retries) -> fallback once -> rules. No network: httpx.MockTransport."""
import json

import httpx
from conftest import make_client

from app.providers import ai as ai_mod
from app.providers.ai import ChainProvider, OpenAICompatibleProvider


def _provider(model, handler, key=None):
    # the separate fallback provider has its own key; the backup model shares the primary's endpoint and key
    key = key or ("fallback-key" if model == "requested-fallback" else "test-key")
    return OpenAICompatibleProvider("https://example.invalid/v1", key, model, timeout=5, max_tokens=200,
                                    max_concurrent=2, max_per_session=50, transport=httpx.MockTransport(handler))


def _timeout(calls):
    def h(req):
        calls.append(json.loads(req.content)["model"])
        raise httpx.ReadTimeout("slow", request=req)
    return h


def _status(code, calls):
    def h(req):
        calls.append(json.loads(req.content)["model"])
        return httpx.Response(code, json={"error": {"message": "no credit"}})
    return h


def _tool_reply(name, args, served_model, calls):
    def h(req):
        calls.append(json.loads(req.content)["model"])
        return httpx.Response(200, json={
            "model": served_model,
            "choices": [{"message": {"content": None, "tool_calls": [
                {"type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5}})
    return h


def ask(c, msg, use_ai=True):
    r = c.post("/api/v1/ai/concierge", json={"town_id": "st-jacobs", "message": msg, "use_ai": use_ai})
    assert r.status_code == 200, r.text
    return r.json()


def test_primary_timeout_then_fallback_answers_and_reports_served_model():
    c = make_client()
    rules = ask(c, "Where can I find a library?", use_ai=False)
    cite = rules["citations"][0]["record_id"]
    p_calls, f_calls = [], []
    # The fallback is asked for "requested-fallback" but the platform reports another served model id.
    chain = ChainProvider(_provider("primary-model", _timeout(p_calls)),
                          _provider("requested-fallback", _tool_reply(
                              "respond", {"answer": "The library is on Queensway Drive.", "citations": [cite]},
                              "served-model-x", f_calls)), interactive_timeout=12)
    ai_mod.set_provider(chain)
    d = ask(c, "Where can I find a library?")
    assert p_calls == ["primary-model"]  # one try, no retries
    assert f_calls == ["requested-fallback"]
    assert d["mode"] == "live"
    assert d["answered_by"] == {"kind": "fallback", "model": "served-model-x"}  # reported, not requested
    assert d["ai_attempts"][0] == {"role": "primary", "requested_model": "primary-model", "error": "timeout"}
    assert "timed out" in d["ai_note"] and "served-model-x" in d["ai_note"]


def test_fallback_402_goes_to_rules_with_note_and_fails_fast_after():
    p_calls, f_calls = [], []
    chain = ChainProvider(_provider("primary-model", _status(503, p_calls)),
                          _provider("fallback-model", _status(402, f_calls)), interactive_timeout=12)
    ai_mod.set_provider(chain)
    c = make_client()
    d = ask(c, "What can I do this weekend?")
    assert d["mode"] == "rules" and d["grounded"] and d["citations"]
    assert d["answered_by"]["kind"] == "rules"
    assert d["ai_status"] == "fallback:payment_required"
    assert [a["error"] for a in d["ai_attempts"]] == ["upstream_error", "payment_required"]
    assert "402" in d["ai_note"] and "Rule-based answer shown" in d["ai_note"]
    # A 402 blocks that provider quietly for a while: the next request does not call it again.
    ask(c, "What can I do this weekend?")
    assert len(f_calls) == 1


def test_primary_success_reports_primary_and_no_fallback_call():
    c = make_client()
    cite = ask(c, "Where can I find a library?", use_ai=False)["citations"][0]["record_id"]
    p_calls, f_calls = [], []
    chain = ChainProvider(_provider("primary-model", _tool_reply("respond", {"answer": "Library.", "citations": [cite]},
                                                                 "primary-model", p_calls)),
                          _provider("fallback-model", _status(402, f_calls)), interactive_timeout=12)
    ai_mod.set_provider(chain)
    d = ask(c, "Where can I find a library?")
    assert d["answered_by"] == {"kind": "primary", "model": "primary-model"} and f_calls == []


def test_classify_uses_chain_and_reports_who_answered():
    p_calls, f_calls = [], []
    chain = ChainProvider(_provider("primary-model", _status(429, p_calls)),
                          _provider("fallback-model", _tool_reply("suggest_triage", {
                              "suggested_category": "lighting", "short_summary": "Light out",
                              "suggested_priority": "normal", "rationale": "Street light not working."},
                              "served-model-y", f_calls)), interactive_timeout=12)
    ai_mod.set_provider(chain)
    c = make_client("resident_a")
    r = c.post("/api/v1/issues/drafts/classify", json={"description": "The lamp post by the theatre is dark.", "use_ai": True})
    d = r.json()
    assert r.status_code == 200 and d["source"] == "ai"
    assert d["answered_by"] == {"kind": "fallback", "model": "served-model-y"}
    assert d["ai_attempts"][0]["error"] == "rate_limited"


def test_capabilities_reports_fallback_from_config_without_probing():
    d = make_client().get("/api/v1/capabilities").json()
    assert "fallback_provider" in d["ai"] and "configured" in d["ai"]["fallback_provider"]
    assert d["ai"]["chain"].startswith("primary model")


def test_backup_model_answers_after_primary_503_and_fallback_402():
    """primary 503 -> fallback provider 402 -> backup model answers and is reported as the fallback."""
    p_calls, f_calls, b_calls = [], [], []
    chain = ChainProvider(_provider("primary-model", _status(503, p_calls)),
                          _provider("requested-fallback", _status(402, f_calls)), 5,
                          backup=_provider("requested-backup", _tool_reply("respond", {"answer": "x"}, "backup-served",
                                                                           b_calls)))
    res = chain.generate([{"role": "user", "content": "hi"}])
    assert (p_calls, f_calls, b_calls) == (["primary-model"], ["requested-fallback"], ["requested-backup"])
    assert res.role == "fallback" and res.model == "backup-served"
    assert [(a["role"], a["error"]) for a in res.attempts] == [("primary", "upstream_error"),
                                                              ("fallback", "payment_required")]


def test_reasoning_effort_is_sent_and_dropped_when_rejected():
    bodies = []

    def h(req):
        body = json.loads(req.content)
        bodies.append(body)
        if "reasoning_effort" in body:
            return httpx.Response(400, json={"error": "unknown parameter"})
        return httpx.Response(200, json={"model": "m", "choices": [{"message": {"content": "ok"}}]})

    p = OpenAICompatibleProvider("https://example.invalid/v1", "test-key", "m", timeout=5, max_tokens=200,
                                 max_concurrent=2, max_per_session=50, transport=httpx.MockTransport(h),
                                 reasoning_effort="low")
    assert p.generate([{"role": "user", "content": "x"}], retries=0).content == "ok"
    p.generate([{"role": "user", "content": "x"}], retries=0)
    assert [b.get("reasoning_effort") for b in bodies] == ["low", None, None]


def test_timeout_opens_the_circuit_and_skips_the_backup_on_the_same_endpoint():
    # A stalled endpoint stalls every model behind the same key: after one timeout the backup is not waited on,
    # and the next request does not wait for the timeout again.
    p_calls, f_calls, b_calls = [], [], []
    chain = ChainProvider(_provider("primary-model", _timeout(p_calls)),
                          _provider("requested-fallback", _status(402, f_calls)), 5,
                          backup=_provider("requested-backup", _timeout(b_calls)))
    for expected_primary in ("timeout", "circuit_open"):
        try:
            chain.generate([{"role": "user", "content": "hi"}])
            raise AssertionError("should have failed")
        except ai_mod.AIUnavailable as e:
            assert e.attempts[0]["error"] == expected_primary
    assert p_calls == ["primary-model"] and b_calls == []  # one real wait in total; the backup was never called
    assert f_calls == ["requested-fallback"]  # 402 is remembered too


def test_endpoint_monitor_pauses_a_stalled_endpoint_and_lifts_the_pause_when_it_recovers():
    state = {"stalled": True, "user_calls": 0}

    def h(req):
        if json.loads(req.content).get("max_tokens") != 1:
            state["user_calls"] += 1
        if state["stalled"]:
            raise httpx.ReadTimeout("slow", request=req)
        return httpx.Response(200, json={"model": "m", "choices": [{"message": {"content": "ok"}}]})

    primary, backup = _provider("primary-model", h), _provider("requested-backup", h)
    chain = ChainProvider(primary, None, 5, backup=backup)
    mon = ai_mod.EndpointMonitor([primary, backup], interval=20)
    assert mon.probe_once() is False and len(mon.group) == 2
    try:  # answered at once: nobody waits for the timeout
        chain.generate([{"role": "user", "content": "x"}])
        raise AssertionError("should have failed")
    except ai_mod.AIUnavailable as e:
        assert [a["error"] for a in e.attempts] == ["circuit_open", "circuit_open"]
    assert state["user_calls"] == 0
    state["stalled"] = False
    assert mon.probe_once() is True
    assert chain.generate([{"role": "user", "content": "x"}]).role == "primary"
