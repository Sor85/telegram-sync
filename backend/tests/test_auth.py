import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, call

import pytest
from telethon import errors
from telethon.tl import types

from app.config import Settings
from app.media import Problem
from app.telegram import Telegram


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
