import pytest
from backend import api, market, paper, premarket, providers, research, store


def test_premarket_levels_frozen_and_no_future_confirmations():
    early = premarket.report(20)["rows"]
    late = premarket.report(market.START)["rows"]
    assert early and [r["symbol"] for r in early] == [r["symbol"] for r in late]
    assert [r["level"] for r in early] == [r["level"] for r in late]
    assert all(
        r["confirmedAt"] is None or r["confirmedAt"] <= market.OPEN + 21 * 60
        for r in early
    )


def test_abstention_for_weak_relative_volume():
    q = {**market.quote("RELIANCE", market.START), "rvol": 0.4}
    assert market.opportunity(q)["bias"] == "No trade"


def test_expiry_and_performance():
    s = store.initial()
    s["cursor"] = market.LAST - 1
    price = market.quote("RELIANCE", s["cursor"])["price"]
    paper.submit(
        s,
        dict(
            id="expiring",
            symbol="RELIANCE",
            side="Buy",
            quantity=1,
            kind="Limit",
            trigger=price * 0.98,
            stop=price * 0.97,
        ),
    )
    paper.advance(s)
    assert s["orders"][0]["status"] == "Expired"
    assert len(s["performance"]) == 2 and s["performance"][-1]["pnl"] == 0
    paper.advance(s)
    assert s["cursor"] == market.LAST


def test_protective_stop_and_fee_accounting():
    s = store.initial()
    symbol = "RELIANCE"
    bar = market.session(symbol)[s["cursor"] + 1]
    s["holdings"][symbol] = dict(quantity=10, cost=1000000, stop=bar["high"] + 1)
    paper.advance(s)
    assert not s["holdings"]
    assert s["orders"][0]["kind"] == "Protective stop"
    assert s["orders"][0]["fill"] == round(bar["open"] * 0.9998, 2)
    assert (
        s["realized"]
        == round(s["orders"][0]["fill"] * 100) * 10
        - round(s["orders"][0]["fee"] * 100)
        - 1000000
    )


def test_historical_news_and_financial_denominator():
    from pathlib import Path
    import json

    item = providers.NewsItem.model_validate(
        json.loads(
            (Path(providers.__file__).parent / "data/historical_news.json").read_text(
                encoding="utf-8"
            )
        )[0]
    )
    with pytest.raises(ValueError):
        providers.NewsItem.model_validate(
            {
                **item.model_dump(),
                "financial_context": dict(
                    amount_inr=100,
                    basis="Revenue",
                    basis_inr=500,
                    basis_asof="2026-01-01T12:00:00Z",
                    source_url="https://example.org/report",
                ),
            }
        )


def test_all_supported_strategies_reconcile():
    bars = market.provider.history("RELIANCE", 90)
    for strategy in research.STRATEGIES:
        config = api.Backtest(symbol="RELIANCE", strategy=strategy)
        result = research.run(bars, config)
        assert result["ending"] == pytest.approx(
            config.capital + sum(t["pnl"] for t in result["trades"])
        )
        assert all(t["opened"] <= t["closed"] for t in result["trades"])
