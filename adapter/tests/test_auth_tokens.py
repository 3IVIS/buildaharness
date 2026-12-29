"""
Which bearer tokens /auth/me accepts and refuses.

Tokens are built by hand with hmac so the cases do not depend on the JWT
library the adapter uses.
"""

import base64
import hashlib
import hmac
import json
import os
import time

import pytest

import redis_client

SECRET = os.environ["JWT_SECRET"]


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _token(claims: dict, key: str = SECRET, alg: str = "HS256") -> str:
    head = _b64(json.dumps({"alg": alg, "typ": "JWT"}).encode())
    body = _b64(json.dumps(claims).encode())
    signing_input = f"{head}.{body}".encode()
    if alg == "none":
        return f"{head}.{body}."
    digest = {"HS384": hashlib.sha384, "HS512": hashlib.sha512}.get(alg, hashlib.sha256)
    return f"{head}.{body}.{_b64(hmac.new(key.encode(), signing_input, digest).digest())}"


async def _register(client) -> dict:
    r = await client.post("/auth/register", json={"email": "tok@example.com", "password": "passw0rd123"})
    assert r.status_code == 201
    return r.json()


def _claims(user_id: str, **over) -> dict:
    claims = {"sub": user_id, "email": "tok@example.com", "jti": "jti-1", "exp": int(time.time()) + 600}
    claims.update(over)
    return {k: v for k, v in claims.items() if v is not None}


async def _status(client, token: str) -> int:
    return (await client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})).status_code


@pytest.mark.asyncio
async def test_valid_tokens_are_accepted(client):
    user = await _register(client)
    uid = user["user_id"]
    assert await _status(client, user["token"]) == 200
    assert await _status(client, _token(_claims(uid))) == 200
    # 30 s leeway on expiry
    assert await _status(client, _token(_claims(uid, exp=int(time.time()) - 5))) == 200


@pytest.mark.asyncio
async def test_issued_token_is_hs256_with_the_expected_claims(client):
    user = await _register(client)
    head, body, signature = user["token"].split(".")
    pad = "=" * 4
    assert json.loads(base64.urlsafe_b64decode(head + pad))["alg"] == "HS256"
    claims = json.loads(base64.urlsafe_b64decode(body + pad))
    assert claims["sub"] == user["user_id"]
    assert claims["jti"] == user["jti"]
    assert claims["exp"] > time.time()
    expected = hmac.new(SECRET.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    assert signature == _b64(expected)


@pytest.mark.asyncio
async def test_bad_tokens_are_refused(client):
    user = await _register(client)
    uid = user["user_id"]
    good = _claims(uid)
    head, _, signature = _token(good).split(".")
    cases = {
        "wrong key": _token(good, key="x" * 40),
        "HS384 with the right key": _token(good, alg="HS384"),
        "HS512 with the right key": _token(good, alg="HS512"),
        "unsigned": _token(good, alg="none"),
        "RS256 header over an HMAC": _token(good, alg="RS256"),
        "expired": _token(_claims(uid, exp=int(time.time()) - 120)),
        "not yet valid": _token(_claims(uid, nbf=int(time.time()) + 600)),
        "changed payload": f"{head}.{_b64(json.dumps(_claims(uid, jti='other')).encode())}.{signature}",
        "no signature": _token(good).rsplit(".", 1)[0] + ".",
        "no sub": _token(_claims(uid, sub=None)),
        "no jti": _token(_claims(uid, jti=None)),
        "numeric sub": _token(_claims(uid, sub=7)),
        "unknown user": _token(_claims("00000000-0000-0000-0000-000000000000")),
        "garbage": "not.a.token",
    }
    got = {name: await _status(client, tok) for name, tok in cases.items()}
    assert got == {name: 401 for name in cases}


@pytest.mark.asyncio
async def test_revoked_token_is_refused_after_logout(client, monkeypatch):
    user = await _register(client)
    revoked: set[str] = set()

    async def revoke(jti: str, ttl: int) -> None:
        assert ttl > 0
        revoked.add(jti)

    async def is_revoked(jti: str) -> bool:
        return jti in revoked

    monkeypatch.setenv("TESTING", "false")
    monkeypatch.setattr(redis_client, "revoke_token", revoke)
    monkeypatch.setattr(redis_client, "is_revoked", is_revoked)
    auth = {"Authorization": f"Bearer {user['token']}"}

    assert await _status(client, user["token"]) == 200
    # a forged token must not revoke anyone
    forged = _token(_claims(user["user_id"], jti=user["jti"]), key="x" * 40)
    assert (await client.post("/auth/logout", headers={"Authorization": f"Bearer {forged}"})).status_code == 204
    assert revoked == set()

    assert (await client.post("/auth/logout", headers=auth)).status_code == 204
    assert revoked == {user["jti"]}
    assert await _status(client, user["token"]) == 401
