from datetime import datetime,timedelta
import pytest
from fastapi import HTTPException
from backend import manual as m
from backend.market import IST

NOW=datetime(2026,12,28,10,tzinfo=IST)


@pytest.fixture
def book(tmp_path,monkeypatch):
    monkeypatch.setattr(m,"PATH",tmp_path/"manual.json")
    return m.load()


def order(**k):
    return m.Order(**{**dict(symbol="ABC",product="Delivery",kind="Market",qty=10,price=100,side="buy",stop=95,target=110,request="test-1234"),**k}).model_dump()


def tick(price,seconds=0):
    return {"ABC":(price,NOW.timestamp()+seconds)}


@pytest.mark.parametrize("short,price,status",[(False,93,"Stop hit"),(False,111,"Target hit"),(True,106,"Stop hit"),(True,87,"Target hit")])
def test_exit(book,short,price,status):
    o=order(product="Intraday",side="sell",stop=105,target=90) if short else order()
    m.submit(book,o,NOW,tick(100))
    m.step(book,NOW,tick(price))
    assert book["positions"]
    m.step(book,NOW+timedelta(seconds=3),tick(price,3))
    x=book["history"][-1]
    assert x["status"]==status and not book["positions"]
    assert book["cash"]==pytest.approx(m.CAPITAL+x["pnl"])
    assert (x["pnl"]>0)==(status=="Target hit")


def test_pending(book):
    m.submit(book,order(kind="Limit"),NOW,tick(101))
    assert m.available(book)<209000
    m.save(book)
    assert m.load()==book
    with pytest.raises(HTTPException):m.submit(book,order(),NOW,tick(100))
    m.step(book,NOW+timedelta(seconds=1),tick(99,1))
    assert book["positions"]["ABC"]["entry"]==99 and not book["pending"]


def test_close_partial(book):
    m.submit(book,order(),NOW,tick(100))
    sale=order(side="sell",price=103,qty=4,position="test-1234",stop=None,target=None,request="test-2345")
    with pytest.raises(HTTPException,match="new trade"):
        m.submit(book,sale,NOW,tick(103))
    m.submit(book,sale,NOW+timedelta(seconds=1),tick(103,1))
    assert book["positions"]["ABC"]["qty"]==6
    m.step(book,NOW+timedelta(seconds=5),tick(92,5))
    assert book["cash"]==pytest.approx(m.CAPITAL+sum(x.get("pnl",0) for x in book["history"]))


def test_squareoff(book):
    m.submit(book,order(product="Intraday"),NOW,tick(100))
    later=NOW.replace(hour=15,minute=15)
    m.step(book,later,{})
    m.step(book,later,{"ABC":(101,later.timestamp()-1)})
    assert book["positions"]
    m.step(book,later,{"ABC":(102,later.timestamp())})
    assert book["history"][-1]["status"]=="Square-off"


def test_market_and_limits(book):
    for o in [order(qty=3000),order(side="sell"),order(stop=102),order(target=90)]:
        with pytest.raises(HTTPException):m.submit(book,o,NOW,tick(100))
    with pytest.raises(HTTPException):m.submit(book,order(),NOW,{})
    m.submit(book,order(kind="Limit"),NOW.replace(hour=18),{})
    assert book["pending"][0]["session"]=="2026-12-29"
    m.step(book,NOW+timedelta(days=2),{})
    assert not book["pending"] and book["history"][-1]["status"]=="Expired"


def test_cancel_and_idempotency(book,monkeypatch):
    monkeypatch.setattr(m.market_check,"_catalogue",lambda d:({"key":("ABC","EQ")},{},[]))
    monkeypatch.setattr(m,"quote_map",lambda now:{})
    o=m.Order(**order(kind="Limit"))
    assert m.place(o)==m.place(o)
    assert len(m.load()["pending"])==1
    m.cancel(o.request)
    assert not m.load()["pending"] and m.available(m.load())==m.CAPITAL
