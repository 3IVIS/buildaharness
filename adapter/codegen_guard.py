"""What a FlowSpec must look like before any compiler writes code from it.

The generated code is executed by the API, so every string from a flow is untrusted. Every compiler calls
prepare_for_codegen() first, so no route to execution can skip these rules:

* identifiers, references and enumerated settings: a restricted character set;
* numeric and boolean settings: must be numbers and booleans, they are written into code as they are;
* condition expressions: a small grammar of values and comparisons, with no calls, subscripts or attributes of values;
* single-line text (names, labels, descriptions, roles): kept to one line and unable to close a comment or docstring.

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
    "delay_ms dimensions frequency_penalty presence_penalty".split()
)
_BOOLEAN_FIELDS = frozenset("async_execution allow_delegation allow_repeat_speaker enabled".split())
_LINE_FIELDS = frozenset(["name", "label", "description", "role"])

# JSON Schemas written by the flow's author: their keys are property names, their values are not settings of ours.
_SCHEMA_FIELDS = frozenset(["output_schema", "input_schema", "resume_schema", "schema", "state_schema"])

_TOKEN = re.compile(
    r"""\s*(?:
        (?P<path>\$(?:\.[A-Za-z_]\w*|\[\d+\])+)
      | (?P<number>-?\d+(?:\.\d+)?)
      | (?P<string>'[^'"\\\n\r{}`$]*'|"[^'"\\\n\r{}`$]*")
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
    text = re.sub(r"[\r\n  \x00]+", " ", text)
    text = text.replace('"""', "'''").replace("*/", "* /").rstrip("\\")
    # a trailing quote would merge with the quotes that close a docstring
    return text + " " if text.endswith('"') else text


def _match(value: Any, pattern: re.Pattern[str], where: str) -> None:
    if isinstance(value, str):
        if not pattern.fullmatch(value):
            raise UnsafeSpecError(f"{where} has characters that are not allowed: {value[:80]!r}")
    elif isinstance(value, list):
        for item in value:
            _match(item, pattern, where)


def _paths(value: Any, where: str) -> None:
    if isinstance(value, dict):
        for item in value.values():
            _paths(item, where)
    else:
        _match(value, _NAME, where)


def _walk(value: Any, where: str, in_schema: bool, depth: int) -> Any:
    if depth > 40:
        raise UnsafeSpecError("spec is nested too deeply")
    if isinstance(value, list):
        return [_walk(item, where, in_schema, depth + 1) for item in value]
    if not isinstance(value, dict):
        return value
    result: dict = {}
    for key, item in value.items():
        if not isinstance(key, str) or not _KEY.fullmatch(key):
            raise UnsafeSpecError(f"key has characters that are not allowed in {where or 'spec'}: {str(key)[:80]!r}")
        here = f"{where}.{key}" if where else key
        schema_here = in_schema or key in _SCHEMA_FIELDS
        if not schema_here and key in _SINGLE_FIELDS and isinstance(item, (dict, list)):
            raise UnsafeSpecError(f"{here} must be a single value")
        if key == "expr" and isinstance(item, str):
            check_expression(item)
        elif key in _AGENT_FIELDS:
            _match(item, _AGENT, here)
        elif key == "type" and schema_here:
            _match(item, _NAME, here)
        elif key == "id" and where == "agents":
            _match(item, _AGENT, here)
        elif key in _NAME_FIELDS:
            _match(item, _NAME, here)
        elif key in _REF_FIELDS:
            _match(item, _REF, here)
        elif key in _URL_FIELDS:
            _match(item, _URL, here)
        elif key in _PROJECT_FIELDS:
            _match(item, _PROJECT, here)
        elif key in _PATH_MAPS and not schema_here:
            _paths(item, here)
        if not schema_here:
            numeric = key in _NUMBER_FIELDS or key.startswith("max_")
            if numeric and not (item is None or isinstance(item, (int, float))):
                raise UnsafeSpecError(f"{here} must be a number")
            boolean = key in _BOOLEAN_FIELDS or key.startswith(("show_", "require_")) or key == "read_only"
            if boolean and not (item is None or isinstance(item, bool)):
                raise UnsafeSpecError(f"{here} must be true or false")
        # harness settings are written into code as they are: only plain names are allowed as text
        if key == "harness_config" and isinstance(item, dict):
            for setting, setting_value in item.items():
                _match(setting_value, _NAME, f"{here}.{setting}")
                if isinstance(setting_value, dict):
                    raise UnsafeSpecError(f"{here}.{setting} must not be an object")
        # transform mappings name where to read from and write to
        if key == "mapping" and isinstance(item, list):
            for entry in item:
                if isinstance(entry, dict):
                    _paths({k: entry[k] for k in ("from", "to") if k in entry}, here)
        if key == "prompt_ref" and isinstance(item, dict) and not isinstance(item.get("version", 0), (int, type(None))):
            raise UnsafeSpecError(f"{here}.version must be a number")
        if key in _LINE_FIELDS and isinstance(item, str):
            result[key] = _single_line(item)
        else:
            result[key] = _walk(item, here, schema_here, depth + 1)
    return result


def prepare_for_codegen(spec: dict) -> dict:
    """Returns a copy of the spec that is safe to write code from, or raises UnsafeSpecError."""
    if not isinstance(spec, dict):
        raise UnsafeSpecError("spec must be a JSON object")
    return _walk(spec, "", False, 0)
