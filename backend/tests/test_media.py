from datetime import datetime, timezone

import pytest
from telethon.tl import types

from app.media import Link, Problem, message_links, message_media, parse_link, protected, video_document, video_filename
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


def photo(sizes=None):
    return types.Photo(
        id=77, access_hash=2, file_reference=b"", date=datetime.now(timezone.utc), dc_id=1,
        sizes=sizes or [
            types.PhotoStrippedSize("i", b"x"),
            types.PhotoSize("m", 320, 240, 100),
            types.PhotoSizeProgressive("y", 1280, 960, [300, 600, 900]),
        ],
        video_sizes=[types.VideoSize("u", 640, 640, 5000)],
    )


def test_media_kinds():
    msg = types.Message(5, types.PeerUser(1), media=types.MessageMediaPhoto(photo=photo()))
    attachment = message_media(msg)
    assert (attachment.kind, attachment.media_id, attachment.filename, attachment.size, attachment.thumb) == (
        "photo", "photo-77", "photo-5.jpg", 900, "y",
    )
    msg.media = types.MessageMediaPhoto(photo=photo([types.PhotoStrippedSize("i", b"x")]))
    assert message_media(msg) is None

    msg.media = types.MessageMediaDocument(document=document("scan.PNG", mime="image/png"))
    assert (message_media(msg).kind, message_media(msg).filename, message_media(msg).thumb) == ("photo", "scan.png", None)
    msg.media = types.MessageMediaDocument(document=document("报告.tar.gz", mime="application/gzip"))
    assert (message_media(msg).kind, message_media(msg).filename) == ("file", "报告.tar.gz")
    msg.media = types.MessageMediaDocument(document=document("CON", mime="application/pdf"))
    assert message_media(msg).filename == "_CON.pdf"
    msg.media = types.MessageMediaDocument(document=document("", mime="application/x-unknown"))
    assert message_media(msg).filename == "file-5.bin"
    msg.media = types.MessageMediaDocument(document=document())
    assert (message_media(msg).kind, message_media(msg).media_id) == ("video", "90")

    for attr in (types.DocumentAttributeAnimated(), types.DocumentAttributeSticker("", types.InputStickerSetEmpty()),
                 types.DocumentAttributeAudio(3, voice=True)):
        msg.media = types.MessageMediaDocument(document=document("a.webp", [attr], "image/webp"))
        assert message_media(msg) is None


def video_variant(document_id, width, height, size=4):
    doc = document(attrs=[types.DocumentAttributeVideo(10, width, height)])
    doc.id = document_id
    doc.size = size
    return doc


@pytest.mark.parametrize(("quality", "expected"), [
    ("original", 90), ("highest", 91), ("1080p", 90), ("720p", 92), ("480p", 93),
])
def test_video_quality_uses_only_available_documents(quality, expected):
    primary = video_variant(90, 1920, 1080)
    highest = video_variant(91, 3840, 2160)
    portrait = video_variant(92, 720, 1280)
    smallest = video_variant(93, 960, 540)
    invalid = video_variant(94, 7680, 4320, size=0)
    playlist = document("video.m3u8", mime="application/vnd.apple.mpegurl")
    playlist.id = 95
    msg = types.Message(1, types.PeerUser(1), media=types.MessageMediaDocument(
        document=primary, alt_documents=[portrait, playlist, invalid, smallest, highest],
    ))
    assert message_media(msg, quality).media_id == str(expected)
    assert message_media(msg, quality, media_id="90").alternate is None
    assert message_media(msg, quality, media_id="92").filename == "clip-720p.mp4"
    assert message_media(msg, quality, media_id="92").alternate is portrait
    assert message_media(msg, quality, media_id="95") is None


def test_video_quality_retains_primary_when_equivalent_or_dimensions_unknown():
    msg = types.Message(1, types.PeerUser(1), media=types.MessageMediaDocument(
        document=video_variant(90, 1920, 1080),
        alt_documents=[video_variant(91, 1920, 1080, 50), video_variant(92, 0, 0, 100)],
    ))
    assert message_media(msg, "highest").media_id == "90"
    assert message_media(msg, "480p").media_id == "90"
    msg.media.document = document()
    msg.media.alt_documents = [video_variant(92, 0, 0, 100)]
    assert message_media(msg, "480p").media_id == "90"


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
