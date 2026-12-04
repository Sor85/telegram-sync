import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, call

import pytest
from fastapi.testclient import TestClient
from telethon import errors
from telethon.tl import types

from app.config import Settings
from app.main import create_app
from app.media import Problem
from app.telegram import Telegram
from test_app import POST


def test_avatar_follows_current_account_and_photo(tmp_path):
    tg = Telegram(Settings("", tmp_path, tmp_path, tmp_path, 123, "a" * 32))
    user = types.User(1, first_name="Test", photo=types.UserProfilePhoto(photo_id=2**62, dc_id=1))
    jpeg = b"\xff\xd8\xffimage"
    client = SimpleNamespace(get_me=AsyncMock(return_value=user), download_profile_photo=AsyncMock(return_value=jpeg),
                             disconnect=AsyncMock(), is_connected=lambda: True, log_out=AsyncMock())
    tg.client = client

    async def run():
        assert await tg.status() == {"step": "ready", "name": "Test", "avatar_version": str(2**62)}
        client.download_profile_photo.assert_not_awaited()
        assert await tg.avatar() == await tg.avatar() == jpeg
        client.download_profile_photo.assert_awaited_once_with(user, file=bytes, download_big=False)
        user.photo = types.UserProfilePhoto(photo_id=3, dc_id=1)
        assert await tg.avatar() == jpeg
        user.id = 4
        assert await tg.avatar() == jpeg
        assert client.download_profile_photo.await_count == 3
        user.photo = types.UserProfilePhotoEmpty()
        assert "avatar_version" not in await tg.status()
        with pytest.raises(Problem, match="没有头像"):
            await tg.avatar()
        user.photo = types.UserProfilePhoto(photo_id=3, dc_id=1)
        client.download_profile_photo.return_value = b"not a jpeg"
        with pytest.raises(Problem, match="无法获取"):
            await tg.avatar()
        client.download_profile_photo.return_value = jpeg
        assert await tg.avatar() == jpeg
        await tg.logout()
        assert tg.avatar_cache is None
        with pytest.raises(Problem, match="需要先登录"):
            await tg.avatar()

    asyncio.run(run())


def test_phone_code_and_two_step_password(tmp_path):
    settings = Settings("t" * 32, tmp_path, tmp_path, tmp_path, 123, "a" * 32)
    tg = Telegram(settings)
    client = SimpleNamespace(
        get_me=AsyncMock(return_value=None), send_code_request=AsyncMock(return_value=SimpleNamespace(phone_code_hash="hash")),
        sign_in=AsyncMock(side_effect=[
            errors.PhoneCodeInvalidError(None), errors.SessionPasswordNeededError(None),
            errors.PasswordHashInvalidError(None), None,
        ]),
    )
    tg._connect = AsyncMock(return_value=client)

    async def run():
        assert await tg.status() == {"step": "phone"}
        with pytest.raises(Problem, match="国际区号"):
            await tg.send_code("13800000000")
        tg._connect.assert_not_awaited()
        phone = "+8613800000000"
        assert await tg.send_code(phone) == {"step": "code"}
        client.send_code_request.assert_awaited_once_with(phone)
        with pytest.raises(Problem, match="验证码不正确"):
            await tg.sign_in("code", "12345")
        assert await tg.sign_in("code", "54321") == {"step": "password"}
        with pytest.raises(Problem, match="密码不正确"):
            await tg.sign_in("password", "bad")
        assert await tg.sign_in("password", "good") == {"step": "ready"}
        assert tg.pending is None
        assert client.sign_in.await_args_list == [
            call(phone=phone, code="12345", phone_code_hash="hash"),
            call(phone=phone, code="54321", phone_code_hash="hash"),
            call(password="bad"), call(password="good"),
        ]
    asyncio.run(run())


@pytest.mark.parametrize("failure, status, code, detail", [
    (errors.ApiIdInvalidError(None), 422, None, "API 凭据"),
    (errors.ApiIdPublishedFloodError(None), 403, None, "限制此 API ID"),
    (errors.PhoneNumberInvalidError(None), 400, "invalid_phone_number", "手机号无效"),
    (errors.PhoneNumberBannedError(None), 403, None, "封禁"),
    (errors.PhoneNumberFloodError(None), 429, None, "次数"),
    (errors.PhonePasswordFloodError(None), 429, None, "次数"),
    (errors.FloodWaitError(None, 37), 429, None, "37 秒"),
    (errors.RPCError(None, "mock-sensitive-payload", 500), 502, None, "服务端日志"),
])
def test_send_code_failure_response_and_safe_log(tmp_path, caplog, failure, status, code, detail):
    settings = Settings("test-web-key", tmp_path, tmp_path / "downloads", tmp_path / "frontend", 123, "a" * 32)
    tg = Telegram(settings)
    phone = "+12025550123"
    client = SimpleNamespace(
        get_me=AsyncMock(return_value=None), send_code_request=AsyncMock(side_effect=failure),
    )
    tg._connect = AsyncMock(return_value=client)

    with TestClient(create_app(settings, tg)) as web:
        assert web.post("/api/session/unlock", json={"key": settings.web_key}, headers=POST).status_code == 200
        response = web.post("/api/telegram/code", json={"phone": phone}, headers=POST)

    assert response.status_code == status
    assert response.json().get("code") == code
    assert detail in response.json()["detail"]
    assert "mock-sensitive-payload" not in response.text
    client.send_code_request.assert_awaited_once_with(phone)
    assert tg.pending is None
    records = [record for record in caplog.records if record.name == "app.telegram"]
    assert len(records) == 1
    assert records[0].getMessage() == (
        f"Telegram code request failed: stage=send_code error={type(failure).__name__} rpc_code={failure.code}"
    )
    assert records[0].exc_info is None


@pytest.mark.parametrize("stage, rpc_code", [("connect", 500), ("check_session", "mock-sensitive-payload")])
def test_send_code_logs_preflight_failure_without_attempting_to_send(tmp_path, caplog, stage, rpc_code):
    tg = Telegram(Settings("", tmp_path, tmp_path, tmp_path, 123, "a" * 32))
    failure = errors.RPCError(None, "mock-sensitive-payload", rpc_code)
    client = SimpleNamespace(get_me=AsyncMock(side_effect=failure), send_code_request=AsyncMock())
    tg._connect = AsyncMock(side_effect=failure) if stage == "connect" else AsyncMock(return_value=client)

    with pytest.raises(Problem, match="服务端日志"):
        asyncio.run(tg.send_code("+12025550123"))

    client.send_code_request.assert_not_awaited()
    assert f"stage={stage} error=RPCError rpc_code={rpc_code if isinstance(rpc_code, int) else '-'}" in caplog.text
    assert "mock-sensitive-payload" not in caplog.text
