from datetime import datetime
from fastapi.testclient import TestClient
import pytest
from starlette.websockets import WebSocketDisconnect

from backend import api, runtime, notifications, upstox_ticks
from backend.market import IST


def test_delta_reset_and_changes():
    a = dict(state="Streaming", ticks={"B":[2,10,1],"A":[1,10,1]})
    b = dict(state="Streaming", ticks={**a["ticks"],"A":[3,11,1]})
    assert runtime.changes(None,a)["reset"]
    assert runtime.changes(a,a)["ticks"] == {}
    assert runtime.changes(a,b)["ticks"] == {"A":[3,11,1]}
    assert runtime.changes(b,dict(state="Delayed",ticks={}))["reset"]


def test_ws_ticket_and_reset(monkeypatch):
    monkeypatch.setattr(api.store,"read",lambda:{"revision":7})
    monkeypatch.setattr(upstox_ticks.prices,"read",lambda:dict(state="Streaming",ticks={"X":[1,2,3]}))
    client = TestClient(api.app)
    key = client.get("/upstox/stream-ticket").json()["ticket"]
    with client.websocket_connect("/stream?delta=1") as ws:
        ws.send_text(key)
        msg=ws.receive_json()
        assert msg["ticks"] == {"X":[1,2,3]} and msg["revision"]==7
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/stream?delta=1") as ws:
            ws.send_text(key)
            ws.receive_json()


def test_alerts_disabled_and_summary(monkeypatch):
    monkeypatch.delenv("MERIDIAN_TELEGRAM",raising=False)
    state=dict(equity=100,netReturnPct=0,openPositions=[],activityLog=["BUY (paper) X"])
    now=datetime(2026,12,28,15,30,tzinfo=IST)
    assert not notifications.events(state,[],now,True)
    monkeypatch.setattr(notifications,"enabled",lambda:True)
    assert len(notifications.events(state,[],now,True))==2
    assert not notifications.events(state,state["activityLog"],now,True)
