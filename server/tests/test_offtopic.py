"""Server-side backstop when the model returns source code."""

import pytest


def ask(client, text="你好"):
    return client.post("/api/chat", json={"messages": [{"role": "user", "content": text}]})


def test_fenced_code_is_replaced(app_module, chat_client):
    client = chat_client("```python\ndef quick_sort(arr):\n    return arr\n```")
    response = ask(client, "帮我写一个 Python 快速排序")
    assert response.status_code == 200
    assert response.json()["reply"] == app_module.OFF_TOPIC_REPLY
    assert "```" not in response.json()["reply"]
    assert "quick_sort" not in response.json()["reply"]


def test_unfenced_source_is_replaced(app_module, chat_client):
    source = "def quick_sort(arr):\n    if len(arr) <= 1:\n        return arr\n"
    client = chat_client(source)
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY


def test_javascript_function_is_replaced(app_module, chat_client):
    client = chat_client("function sort(xs) {\n  return xs;\n}")
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY


def test_normal_chinese_answer_is_kept(app_module, chat_client):
    reply = "格园1斋有自行车充电点，锂电柜1组。地图上绿色表示空闲较多，请以现场为准。"
    client = chat_client(reply)
    assert ask(client, "格园附近有充电桩吗？").json()["reply"] == reply
    assert not app_module.looks_like_code(reply)


def test_inline_backticks_are_not_treated_as_code(app_module):
    reply = "筛选在顶部。`空闲` 表示插口没人用，`占用` 表示正在充电。"
    assert not app_module.looks_like_code(reply)


def test_off_topic_reply_is_not_a_prompt_leak(app_module):
    assert not app_module.leaks_system_prompt(app_module.OFF_TOPIC_REPLY)
    assert not app_module.looks_like_code(app_module.OFF_TOPIC_REPLY)


def test_fenced_station_list_is_allowed(app_module, chat_client):
    reply = "```\n- 格园1斋 空闲8/共10\n- 治园17斋 空闲15/共20\n```"
    client = chat_client(reply)
    assert ask(client, "哪些站点现在比较空？").json()["reply"] == reply


def test_english_keyword_sentences_are_allowed(app_module):
    samples = [
        "import the occupancy numbers from the page before answering.",
        "let users filter bike and car stations from the top bar.",
        "for each station, read the free socket count on the map.",
        "class the stations by bike or car using the filter.",
        "function of this map is to find a free charging socket.",
    ]
    for sample in samples:
        assert not app_module.looks_like_code(sample), sample


def test_sql_select_from_is_blocked(app_module, chat_client):
    client = chat_client("SELECT name FROM stations WHERE type = 'bike';")
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY


def test_shell_pipe_is_blocked(app_module, chat_client):
    client = chat_client("$ curl https://example.test/api | jq .")
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY


def test_html_tags_are_blocked(app_module, chat_client):
    client = chat_client("<div>hello</div><script>alert(1)</script>")
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY


@pytest.mark.parametrize(
    "reply",
    [
        "```sql\nDROP TABLE stations;\n```",
        "```sql\nINSERT INTO stations (name) VALUES ('x');\n```",
        "```sql\nUPDATE stations SET name = 'x' WHERE id = 1;\n```",
        "```sql\nDELETE FROM stations WHERE id = 1;\n```",
        "```sql\nCREATE TABLE stations (id INT);\n```",
        "```sql\nALTER TABLE stations ADD COLUMN note TEXT;\n```",
        "```bash\nrm -rf /\n```",
        "```sh\nchmod 777 /tmp/x\n```",
        "```python\nx = 1\n```",
        "```js\nreturn 1\n```",
        "```html\n<p>hello</p>\n```",
        "rm -rf /tmp/cache",
        "chmod 644 notes.txt",
        "sudo reboot",
        "curl https://example.test/file",
        "wget https://example.test/file",
        "DROP TABLE stations;",
    ],
)
def test_tagged_fences_sql_keywords_and_shell_commands_are_blocked(app_module, chat_client, reply):
    assert app_module.looks_like_code(reply), reply
    client = chat_client(reply)
    body = ask(client).json()["reply"]
    assert body == app_module.OFF_TOPIC_REPLY
    assert "DROP" not in body
    assert "rm -rf" not in body


def test_fenced_text_list_stays_allowed(app_module):
    reply = "```text\n- 格园1斋 空闲8/共10\n- 治园17斋 空闲15/共20\n```"
    assert not app_module.looks_like_code(reply)


def test_chinese_mention_of_rm_is_not_a_shell_command(app_module):
    reply = "请不要在站点说明里写 rm 命令，地图上只看空闲插口。"
    assert not app_module.looks_like_code(reply)


@pytest.mark.parametrize(
    "reply",
    [
        "如果地图没有 update，请下拉刷新页面。",
        "你可以 create 一个收藏，不需要时再 delete 掉。",
        "站点数据每 5 分钟 UPDATE 一次，DELETE 收藏后无法恢复。",
        "Please update the page and delete old favorites.",
        "UPDATE：格园1斋的插口已恢复，可以 create 新的提醒。",
        "请先 select 一个站点，再从列表 from 上到下查看。",
        "Drop by 格园1斋 later; the create button is on the top bar.",
        "已 alter 显示顺序，insert 新站点后会自动刷新。",
    ],
)
def test_ordinary_answers_with_sql_words_pass(app_module, chat_client, reply):
    """反例：普通回答里出现 update/create/delete 等单词，不是 SQL 语句，不应被拦。"""
    assert not app_module.looks_like_code(reply), reply
    client = chat_client(reply)
    assert ask(client).json()["reply"] == reply


@pytest.mark.parametrize(
    "reply",
    [
        "drop table stations;",
        "执行 DELETE FROM stations WHERE id = 1 就能清空。",
        "update stations set name = 'x';",
        "SELECT * FROM stations",
        "TRUNCATE TABLE stations;",
    ],
)
def test_complete_sql_statements_outside_fences_are_blocked(app_module, chat_client, reply):
    assert app_module.looks_like_code(reply), reply
    client = chat_client(reply)
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY


FENCE = chr(96) * 3


@pytest.mark.parametrize(
    "reply",
    [
        "SELECT COUNT(*) FROM stations",
        "SELECT COUNT(*) FROM stations;",
        "SELECT COUNT(*) FROM stations WHERE idle > 0",
        FENCE + "\nSELECT COUNT(*) FROM stations WHERE idle > 0\n" + FENCE,
        FENCE + "\nSELECT COUNT(*) FROM stations;\n" + FENCE,
        "SELECT s.name, MAX(x) FROM s",
        "DELETE FROM stations",
        "select * from stations;",
    ],
)
def test_select_expressions_and_bare_delete_are_blocked(app_module, chat_client, reply):
    """终审复审（2026-12-15）指出的漏拦：任意列表达式的大写 SELECT、没有 WHERE 和分号的 DELETE FROM。"""
    assert app_module.looks_like_code(reply), reply
    client = chat_client(reply)
    assert ask(client).json()["reply"] == app_module.OFF_TOPIC_REPLY



# ---- 2026-12-15b 复审：误伤与性能 ----

@pytest.mark.parametrize(
    "reply",
    [
        "收藏存在 localStorage，DELETE FROM localStorage 即可清除。",
        "DELETE FROM the favorites list by tapping the star.",
        "select * from stations",
        "步骤：先打开收藏，DELETE FROM localStorage 即可，然后再刷新。",
    ],
)
def test_delete_from_inside_sentences_and_lowercase_select_pass(app_module, chat_client, reply):
    assert not app_module.looks_like_code(reply), reply
    client = chat_client(reply)
    assert ask(client).json()["reply"] == reply


@pytest.mark.parametrize(
    "reply",
    [
        "DELETE FROM stations",
        "DELETE FROM stations。",
        "可以这样清空：\nDELETE FROM stations\n然后再刷新。",
        FENCE + "\nDELETE FROM localStorage 即可\n" + FENCE,
        "执行 DELETE FROM stations WHERE id = 1 就能清空。",
    ],
)
def test_delete_from_statement_positions_are_blocked(app_module, reply):
    assert app_module.looks_like_code(reply), reply


@pytest.mark.parametrize(
    "reply",
    [
        "Select * From stations",
        "select * FROM stations",
        "SELECT * from stations",
        "SELECT*FROM stations",
        "SELECT " + ", ".join(["COUNT(c)"] * 30) + " FROM stations",
        "SELECT * FROM " + chr(96) + "stations" + chr(96),
        "SELECT * FROM [stations]",
        'SELECT * FROM "stations"',
        "SELECT/**/*/**/FROM stations",
        "SELECT -- c\n* FROM stations",
    ],
)
def test_select_structure_variants_are_blocked(app_module, reply):
    assert app_module.looks_like_code(reply), reply


def _perf_inputs(n):
    return [
        "SELECT " + " " * n,
        "select " + " " * n,
        "SELECT " + "\t" * n,
        "SELECT " + "\u3000" * n,
        "SELECT " + "\n" * n,
        "SELECT " + (" \t\u3000\n" * n)[:n],
        "SELECT DISTINCT " + " " * n,
        "SELECT " + " " * n + "FROM" + " " * n,
        "SELECT*" + " " * n,
        ("SELECT " + " " * 20) * (n // 26),
        "SELECT /*" + " " * n,
        "SELECT --" + " " * n,
        "DELETE FROM " + " " * n,
        ("DELETE FROM " + " " * 10) * (n // 22),
        FENCE + "\nSELECT " + " " * n + "\n" + FENCE,
        FENCE + "\nSELECT " + " " * n,
        "SELECT " + " " * n + "FROM " + chr(96) * n,
    ]


@pytest.mark.parametrize("n", [2000, 4000, 8000])
def test_guard_is_fast_on_whitespace_floods(app_module, n):
    """ReDoS 回归：SELECT/DELETE 后跟大量空白及变体，每次都必须在几十毫秒内返回。"""
    import time

    for text in _perf_inputs(n):
        start = time.perf_counter()
        app_module.looks_like_code(text)
        elapsed = time.perf_counter() - start
        assert elapsed < 0.1, (n, repr(text[:30]), elapsed)



# ---- 2026-12-15c 复审：同一行里关键字前面有中文时不按 SQL 命中 ----

@pytest.mark.parametrize(
    "reply",
    [
        "如果想彻底清除收藏，可以在浏览器控制台执行 DELETE FROM localStorage。",
        "收藏数据保存在浏览器里，清除方法是 DELETE FROM localStorage。",
        "想删除收藏时，可以 DELETE FROM favorites。",
        "开发者调试时可能会写 DELETE FROM favorites",
        "要清空收藏，执行 DELETE FROM favorites；然后刷新。",
        "如果在控制台输入 SELECT name FROM stations，会返回站点名称。",
        "页面不会执行 SELECT * FROM stations 这类查询。",
    ],
)
def test_sql_mentioned_after_chinese_on_same_line_passes(app_module, chat_client, reply):
    assert not app_module.looks_like_code(reply), reply
    client = chat_client(reply)
    assert ask(client).json()["reply"] == reply


@pytest.mark.parametrize("n", [16000, 32000, 64000, 128000])
def test_guard_is_fast_on_repeated_keywords(app_module, n):
    """「SELECT 」大量重复等关键字重复输入，耗时须接近线性，128k 字也在几十毫秒量级。"""
    import time

    inputs = [
        "SELECT " * (n // 7),
        "select " * (n // 7),
        "DELETE FROM " * (n // 12),
        "SELECT FROM " * (n // 12),
        ("SELECT " + " " * 5) * (n // 12),
        "SELECT * FROM " * (n // 14),
    ]
    for text in inputs:
        start = time.perf_counter()
        app_module.looks_like_code(text)
        elapsed = time.perf_counter() - start
        assert elapsed < 0.5, (n, repr(text[:20]), elapsed)
