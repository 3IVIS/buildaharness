"""What a FlowSpec must look like before any compiler writes code from it.

The generated code is executed by the API, so every string from a flow is untrusted. Every compiler calls
prepare_for_codegen() first, so no route to execution can skip these rules:

* identifiers, references and enumerated settings: a restricted character set;
* numeric and boolean settings: must be numbers and booleans, they are written into code as they are;
* condition expressions: a small grammar of values and comparisons, with no calls, subscripts or attributes of values;
* single-line text (names, labels, descriptions, roles): kept to one line and unable to close a comment or docstring.

A setting these rules know must also have the right kind of JSON value: a list or object where text belongs is
refused, never passed on unchecked. The exceptions are the author's own data (schema defaults and examples, initial
inputs, a registered node's config), which the compilers only ever write as quoted literals.

Free text (prompts, goals) may hold anything; the compilers escape it where they write it.
"""

from __future__ import annotations

import re
from typing import Any


class UnsafeSpecError(ValueError):
    pass


_KEY = re.compile(r"[A-Za-z0-9_$.\-@/\[\]]*")
_NAME = re.compile(r"[A-Za-z0-9_$.\-\[\]]*")
_REF = re.compile(r"[A-Za-z0-9_\-./:@~+]*")
# a URL may name environment variables: ${TAVILY_MCP_URL}
_URL = re.compile(r"(?:[A-Za-z0-9_\-./:@~+?&=%#]|\$\{[A-Za-z_]\w*\})*", re.ASCII)
# Agent ids may be written like names ("Senior Writer"). No quotes: some compilers quote them by hand.
_AGENT = re.compile(r"[A-Za-z0-9_\-. ]*")
_PROJECT = re.compile(r"[A-Za-z0-9_\-./: ]*")

# Keys whose string value (or, for lists, whose every string item) is an identifier, path or enumerated setting.
_NAME_FIELDS = frozenset(
    "id type from to target default_target store_id tool_id output_key output_field flow_ref mode backend "
    "tier scope write_mode retrieval_mode memory_access tool_approval source process_type speaker_selection "
    "join_reducer wait_for provider on_timeout on_fail backoff memory_store_id reducer input_key "
    "result_key concept_id process_concept_id spec_version targets context_from tools compatible "
    "preferred_adapter".split()
)
_REF_FIELDS = frozenset(
    "tool_ref fn_ref join_fn_ref speaker_selection_fn_ref reducer_fn_ref connection_env model embedding_model "
    "namespace".split()
)
_URL_FIELDS = frozenset(["mcp_server_url"])
_AGENT_FIELDS = frozenset(["agent_ref", "manager_agent_ref", "agents"])
_PROJECT_FIELDS = frozenset(["project"])
# Settings that name one thing: a list or object here would be written into code with its contents unchecked.
_SINGLE_FIELDS = frozenset(
    "expr output_key output_field store_id tool_id memory_store_id flow_ref default_target input_key result_key "
    "concept_id process_concept_id tool_ref fn_ref join_fn_ref speaker_selection_fn_ref reducer_fn_ref".split()
)
# Maps from a name to a path (parallel_fork nests one level deeper).
_PATH_MAPS = frozenset(["input_map", "output_map"])
_NUMBER_FIELDS = frozenset(
    "max_rounds max_iter max_tokens temperature top_p top_k min_score timeout_seconds max_attempts max_retries "
    "delay_ms dimensions frequency_penalty presence_penalty concurrency node_version".split()
)
_BOOLEAN_FIELDS = frozenset("async_execution allow_delegation allow_repeat_speaker enabled".split())
_LINE_FIELDS = frozenset(["name", "label", "description", "role", "title"])
# Free text: any characters, but it must be text.
_TEXT_FIELDS = frozenset(
    "goal backstory system_prompt prompt_template prompt task_description expected_output retry_prompt "
    "initial_message key_expr query_expr value_expr over".split()
)
# Maps keyed by names the author chose: an entry called "name" or "model" is not a setting.
_NAMED_MAPS = frozenset(["tools", "memory_stores", "properties", "$defs", "definitions", "patternProperties"])
# The author's own data inside a schema.
_SCHEMA_DATA = frozenset(["default", "enum", "const", "example", "examples"])

# JSON Schemas written by the flow's author: their keys are property names, their values are not settings of ours.
_SCHEMA_FIELDS = frozenset(["output_schema", "input_schema", "resume_schema", "schema", "state_schema"])

_TOKEN = re.compile(
    r"""\s*(?:
        (?P<path>\$(?:\.[A-Za-z_]\w*|\[\d+\])+)
      | (?P<number>-?\d+(?:\.\d+)?)
      | (?P<string>'[^'"\\\x00-\x08\x0a-\x1f\x85\u2028\u2029{}`$]*'|"[^'"\\\x00-\x08\x0a-\x1f\x85\u2028\u2029{}`$]*")
      | (?P<word>[A-Za-z_]\w*)
      | (?P<op>==|!=|>=|<=|&&|\|\||>|<|!|\(|\))
    )""",
    re.VERBOSE | re.ASCII,
)
_COMPARISONS = frozenset(["==", "!=", ">", ">=", "<", "<=", "contains", "in"])
_LITERALS = frozenset(["true", "false", "null", "True", "False", "None"])


def check_expression(expression: str) -> None:
    """or := and (('||'|'or') and)*; and := unary (('&&'|'and') unary)*; unary := ('!'|'not') unary | comparison;
    comparison := operand (operator operand)?; operand := $.path | number | string | true/false/null | '(' or ')'."""
    tokens: list[tuple[str, str]] = []
    position = 0
    while expression[position:].strip():
        match = _TOKEN.match(expression, position)
        if not match:
            raise UnsafeSpecError(f"unsupported condition expression: {expression!r}")
        kind = match.lastgroup or ""
        tokens.append((kind, match.group(kind)))
        position = match.end()
    index = 0

    def peek() -> str:
        return tokens[index][1] if index < len(tokens) else ""

    def fail() -> UnsafeSpecError:
        return UnsafeSpecError(
            f"unsupported condition expression: {expression!r}. "
            "Use $.state paths, numbers, quoted text, true/false/null, "
            "==, !=, <, <=, >, >=, contains, in, &&, ||, !, and parentheses."
        )

    def take() -> tuple[str, str]:
        nonlocal index
        if index >= len(tokens):
            raise fail()
        index += 1
        return tokens[index - 1]

    def operand(depth: int) -> None:
        kind, text = take()
        if text == "(":
            disjunction(depth + 1)
            if take()[1] != ")":
                raise fail()
        elif not (kind in ("path", "number", "string") or text in _LITERALS):
            raise fail()

    def unary(depth: int) -> None:
        if depth > 20:
            raise fail()
        if peek() in ("!", "not"):
            take()
            unary(depth + 1)
            return
        operand(depth)
        if peek() in _COMPARISONS:
            take()
            operand(depth)

    def conjunction(depth: int) -> None:
        unary(depth)
        while peek() in ("&&", "and"):
            take()
            unary(depth)

    def disjunction(depth: int) -> None:
        conjunction(depth)
        while peek() in ("||", "or"):
            take()
            conjunction(depth)

    if not tokens:
        return
    disjunction(0)
    if index != len(tokens):
        raise fail()


def _single_line(text: str) -> str:
    # every character str.splitlines() (which the compilers indent by) or JavaScript may end a line at
    text = re.sub(r"[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029\x00]+", " ", text)
    text = text.replace('"""', "'''").replace("*/", "* /").rstrip("\\")
    # a trailing quote would merge with the quotes that close a docstring
    return text + " " if text.endswith('"') else text


def _match(value: Any, pattern: re.Pattern[str], where: str) -> None:
    """Text of the allowed characters, a list of such texts, or nothing. Any other kind of value is refused."""
    if value is None:
        return
    for item in value if isinstance(value, list) else [value]:
        if not isinstance(item, str):
            raise UnsafeSpecError(f"{where} must be text")
        if not pattern.fullmatch(item):
            raise UnsafeSpecError(f"{where} has characters that are not allowed: {item[:80]!r}")


def _paths(value: Any, where: str) -> None:
    """A map from a name to a path, or to a literal number or boolean."""
    if isinstance(value, dict):
        for item in value.values():
            _paths(item, where)
    elif not isinstance(value, (int, float)):
        _match(value, _NAME, where)


def _check_setting(key: str, item: Any, here: str, where: str, in_schema: bool) -> None:
    """The rule for the setting called ``key``: its kind of value, and for names and references its characters."""
    if key == "expr":
        if isinstance(item, str):
            check_expression(item)
        elif item is not None:
            raise UnsafeSpecError(f"{here} must be text")
    elif key in _AGENT_FIELDS:
        # the top-level agents list holds the agents themselves
        if key == "agents" and not where and isinstance(item, list) and all(isinstance(a, dict) for a in item):
            return
        _match(item, _AGENT, here)
    elif key == "type" and in_schema:
        _match(item, _NAME, here)
    elif key == "id" and where == "agents":
        _match(item, _AGENT, here)
    elif key in _NAME_FIELDS:
        if key == "tools" and isinstance(item, dict):  # the tool definitions, not a list of their ids
            return
        if key == "wait_for" and isinstance(item, int):
            return
        _match(item, _NAME, here)
    elif key in _REF_FIELDS:
        _match(item, _REF, here)
    elif key in _URL_FIELDS:
        _match(item, _URL, here)
    elif key in _PROJECT_FIELDS:
        _match(item, _PROJECT, here)
    elif key in _PATH_MAPS and not in_schema:
        if item is not None and not isinstance(item, dict):
            raise UnsafeSpecError(f"{here} must be an object")
        _paths(item, here)
    elif key in _LINE_FIELDS or key in _TEXT_FIELDS:
        if item is not None and not isinstance(item, str):
            raise UnsafeSpecError(f"{here} must be text")


def _check_harness_config(config: dict, where: str) -> None:
    """Harness settings are written into code as they are: only plain names are allowed as text."""
    for setting, value in config.items():
        here = f"{where}.{setting}"
        for item in value if isinstance(value, list) else [value]:
            if isinstance(item, (dict, list)):
                raise UnsafeSpecError(f"{here} must not be an object")
            if isinstance(item, str):
                _match(item, _NAME, here)


def _walk(value: Any, where: str, in_schema: bool, data: bool, depth: int, named: bool = False) -> Any:
    """``named``: the keys of this object are names the author chose. ``data``: this is the author's own data."""
    if depth > 40:
        raise UnsafeSpecError("spec is nested too deeply")
    if isinstance(value, list):
        return [_walk(item, where, in_schema, data, depth + 1) for item in value]
    if not isinstance(value, dict):
        return value
    result: dict = {}
    for key, item in value.items():
        if not isinstance(key, str) or not _KEY.fullmatch(key):
            raise UnsafeSpecError(f"key has characters that are not allowed in {where or 'spec'}: {str(key)[:80]!r}")
        here = f"{where}.{key}" if where else key
        schema_here = in_schema or key in _SCHEMA_FIELDS
        data_here = data or (in_schema and key in _SCHEMA_DATA) or key == "initial_inputs"
        data_here = data_here or (key == "config" and "node_id" in value)
        if not schema_here and key in _SINGLE_FIELDS and isinstance(item, (dict, list)):
            raise UnsafeSpecError(f"{here} must be a single value")
        if not data and not named:
            _check_setting(key, item, here, where, schema_here)
        elif not named and isinstance(item, str) and key not in _PATH_MAPS:
            # inside the author's data only what is text is held to the rules of its key
            _check_setting(key, item, here, where, schema_here)
        if not schema_here and not named:
            numeric = key in _NUMBER_FIELDS or key.startswith("max_")
            if numeric and not (item is None or isinstance(item, (int, float))):
                raise UnsafeSpecError(f"{here} must be a number")
            boolean = key in _BOOLEAN_FIELDS or key.startswith(("show_", "require_")) or key == "read_only"
            if boolean and not (item is None or isinstance(item, bool)):
                raise UnsafeSpecError(f"{here} must be true or false")
        if key == "harness_config" and not named and item is not None:
            if not isinstance(item, dict):
                raise UnsafeSpecError(f"{here} must be an object")
            _check_harness_config(item, here)
        # transform mappings name where to read from and write to
        if key == "mapping" and isinstance(item, list):
            for entry in item:
                if isinstance(entry, dict):
                    _paths({k: entry[k] for k in ("from", "to") if k in entry}, here)
        if key == "prompt_ref" and isinstance(item, dict) and not isinstance(item.get("version", 0), (int, type(None))):
            raise UnsafeSpecError(f"{here}.version must be a number")
        if key in _LINE_FIELDS and isinstance(item, str):
            result[key] = _single_line(item)
            continue
        # the keys of a named map, and of a schema written as a plain {field: ...} map, are not settings
        entries_named = not named and (
            key in _NAMED_MAPS
            or key in _PATH_MAPS
            or (key in _SCHEMA_FIELDS and isinstance(item, dict) and not {"type", "properties"} & item.keys())
        )
        result[key] = _walk(item, here, schema_here, data_here, depth + 1, entries_named)
    return result


def prepare_for_codegen(spec: dict) -> dict:
    """Returns a copy of the spec that is safe to write code from, or raises UnsafeSpecError."""
    if not isinstance(spec, dict):
        raise UnsafeSpecError("spec must be a JSON object")
    return _walk(spec, "", False, False, 0)
