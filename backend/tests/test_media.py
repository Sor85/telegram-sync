from datetime import datetime, timezone

import pytest
from telethon.tl import types

from app.media import Link, Problem, message_links, parse_link, protected, video_document, video_filename
from app.telegram import check_topic


@pytest.mark.parametrize(("raw", "parsed"), [
    ("https://t.me/Example/123", Link("example", 123)),
    ("t.me/c/123456789/55?single", Link(123456789, 55, single=True)),
    ("https://t.me/c/123456789/49/55", Link(123456789, 55, 49)),
    ("https://telegram.me/example/55?thread=49&t=2m4s", Link("example", 55, 49)),
    ("https://t.me/s/example/55", Link("example", 55)),
])
def test_links(raw, parsed):
    assert parse_link(raw) == parsed
    assert parse_link(parsed.url) == parsed


@pytest.mark.parametrize("raw", [
    "https://t.me.evil.example/name/1", "https://t.me@evil.example/name/1",
    "https://example.org/video.mp4", "https://t.me/+/123", "https://t.me/c/9/1?comment=8",
    "https://t.me/example/3/5?thread=4", "https://t.me/example/s/2", "https://t.me/c/9/2147483648",
])
def test_invalid_links(raw):
    with pytest.raises(Problem):
        parse_link(raw)


def document(filename="clip.mp4", attrs=(), mime="video/mp4"):
    return types.Document(
        id=90, access_hash=2, file_reference=b"", date=datetime.now(timezone.utc),
        mime_type=mime, size=4, dc_id=1, attributes=[types.DocumentAttributeFilename(filename), *attrs],
    )


def test_video_detection_and_filename():
    doc = document("..\\..\\CON.mp4")
    msg = types.Message(1, types.PeerUser(1), media=types.MessageMediaDocument(document=doc))
    assert video_document(msg) is doc
    assert video_filename(doc, 1) == "_CON.mp4"
    msg.media.ttl_seconds = 10
    assert protected(msg)
    msg.media.document = document(attrs=[types.DocumentAttributeAnimated()])
    assert video_document(msg) is None
    msg.media.document = document("a" * 200 + ".html")
    assert video_filename(msg.media.document, 1) == "a" * 150 + ".mp4"


def test_saved_entities_and_plain_links():
    msg = types.Message(1, types.PeerUser(1), message="隐藏 https://t.me/c/9/5。", entities=[
        types.MessageEntityTextUrl(0, 2, "https://t.me/example/8"),
    ])
    assert message_links(msg) == [Link("example", 8), Link(9, 5)]


def test_topic_respects_reply_to_top_id():
    chat = types.Channel(9, "论坛", types.ChatPhotoEmpty(), datetime.now(timezone.utc), forum=True)
    msg = types.Message(7, types.PeerChannel(9), reply_to=types.MessageReplyHeader(
        reply_to_msg_id=5, reply_to_top_id=3, forum_topic=True,
    ))
    check_topic(msg, chat, 3)
    with pytest.raises(Problem, match="不属于"):
        check_topic(msg, chat, 5)
    msg.reply_to = types.MessageReplyHeader(reply_to_msg_id=5)
    check_topic(msg, chat, 1)
