// @vitest-environment node
// The branches that the golden flows do not reach. `contains`, `warnings` and `sha256` (of the whole generated code)
// were recorded from the Python compiler this one replaced; an intended change updates them.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { SpecError } from './check-shape'
import { compileMaf, safeId, type MafToolImpl } from './maf'
import type { RawSpec } from './types'

interface Case { name: string; spec: RawSpec; contains: string[]; warnings: string[]; sha256: string; extra?: unknown }

const CASES: Case[] = [
  {
    "name": "an empty spec",
    "spec": {
      "id": "f",
      "nodes": []
    },
    "contains": [
      "# Empty spec \u2014 no nodes to compile."
    ],
    "warnings": [],
    "sha256": "70cfa67d0f162e3ba02f6912a201b665ca9d82f2b40e592d11350be25671f7ff"
  },
  {
    "name": "a flow with no input node",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "a",
          "type": "mystery"
        }
      ]
    },
    "contains": [
      "async def node_a(state: dict) -> dict:\n    return {}  # stub for unsupported type 'mystery'",
      "    return state"
    ],
    "warnings": [
      "Unknown node type 'mystery' for 'a' \u2014 stub node emitted",
      "No input node found \u2014 flow runner may be empty"
    ],
    "sha256": "62b51de64efd8ba8cc128ccdb6491a7c293c42d4e54c21b561fa591c0d258478"
  },
  {
    "name": "an unknown node type, and an annotation on the way",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "note",
          "type": "annotation"
        },
        {
          "id": "a-b",
          "type": "mystery",
          "label": "Odd one"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "note"
        },
        {
          "from": "note",
          "to": "a-b"
        }
      ]
    },
    "contains": [
      "# Odd one (mystery)\nasync def node_a_b(state: dict) -> dict:\n    return {}  # stub for unsupported type 'mystery'",
      "    state = {**state, **(await _exec_node('a-b', node_a_b, state, on_node_start, on_node_done))}"
    ],
    "warnings": [
      "Unknown node type 'mystery' for 'a-b' \u2014 stub node emitted"
    ],
    "sha256": "71f845f424b2930a96b2e3de406a93f00f0a6da15c80de58e486b56ac70d138c"
  },
  {
    "name": "llm_call without output_key",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "llm_call"
        },
        {
          "id": "b",
          "type": "llm_call",
          "structured_output": {
            "type": "object"
          }
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        },
        {
          "from": "a",
          "to": "b"
        }
      ]
    },
    "contains": [
      "    settings.temperature = 0.7",
      "    return {}"
    ],
    "warnings": [
      "llm_call 'a' has no output_key \u2014 result will be discarded (ADR-001)",
      "llm_call 'b' has no output_key \u2014 result will be discarded (ADR-001)"
    ],
    "sha256": "4cba97adebf4c090614fcf2ec576dae335acec4527c86c716f1727ff93dfc098"
  },
  {
    "name": "tool_invoke of an unregistered tool",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "t",
          "type": "tool_invoke",
          "tool_id": "nope"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "t"
        }
      ]
    },
    "contains": [
      "    result = await None(**{'query': str(state)})\n    return {'result': result}"
    ],
    "warnings": [
      "tool_invoke 't': tool_id='nope' not in tools registry \u2014 stub emitted"
    ],
    "sha256": "9ce25c7745656eee2776f97236c722a130758fd2385b1803d1b0cfabda8bcb63"
  },
  {
    "name": "input_map and output_map that are not objects",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "t",
          "type": "tool_invoke",
          "input_map": [
            "a.b"
          ],
          "output_map": "out"
        },
        {
          "id": "s",
          "type": "subgraph",
          "flow_ref": "other-flow",
          "input_map": [
            "x"
          ]
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "t"
        },
        {
          "from": "t",
          "to": "s"
        }
      ]
    },
    "contains": [
      "    result = await None(**['a.b'])\n    return 'out'",
      "    # subgraph: flow_ref='other-flow'\n    # from other_flow_flow import run_flow as _sub_run\n    # return _sub_run(['x'])\n    raise NotImplementedError(\"\"\"Subgraph other-flow not wired \u2014 see comment above\"\"\")"
    ],
    "warnings": [
      "tool_invoke 't': tool_id='' not in tools registry \u2014 stub emitted",
      "subgraph 's': compile flow_ref='other-flow' separately and call its run_flow() function"
    ],
    "sha256": "bd264fdf01427d4316e6125514796385816ecafc0e674749464d6b6e848428c2"
  },
  {
    "name": "an MCP tool used by an agent, and one nobody implements",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "agent_role",
          "config": {
            "agent_ref": "Senior Writer",
            "tool_approval": "human"
          }
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        }
      ],
      "agents": [
        {
          "id": "Senior Writer",
          "tools": [
            "search",
            "plain",
            "missing"
          ]
        }
      ],
      "tools": {
        "search": {
          "source": "mcp",
          "mcp_server_url": "${SEARCH_URL}",
          "description": "Find it's \"here\""
        },
        "plain": {
          "description": "ends in \"quote\""
        }
      }
    },
    "contains": [
      "    async def search(self, query: str) -> str:\n        # MCP tool \u2014 calls server at env var 'SEARCH_URL'\n        import httpx\n        url = os.environ.get('SEARCH_URL', '')\n        if not url:\n            raise RuntimeError(f\"MCP server URL env var 'SEARCH_URL' is not set\")\n        async with httpx.AsyncClient() as client:\n            r = await client.post(url, json={'query': query})\n            return r.text\n",
      "    async def plain(self, query: str = '') -> str:\n        \"\"\"ends in \"quote\" \"\"\"\n        return \"Tool plain is not yet configured in this runtime.\"",
      "    @kernel_function(name='search', description='Find it\\'s \"here\" ')",
      "_PLUGINS = KernelPlugin.from_object('tools', _TOOL_STUBS)",
      "    kernel.add_plugin(_PLUGINS, plugin_name='tools')",
      "        name='Senior_Writer',",
      "    # tool_approval=human \u2014 pause for approval before tool calls (ADR-001 Q29)\n    raise _HitlPause(\n        node_id='a',\n        prompt=\"\"\"Approve tool calls for agent Senior Writer?\"\"\",\n        fields=['approved'],\n    )"
    ],
    "warnings": [],
    "sha256": "aea1fd6f064f72be7ec66fea2fa73d7415767184b0ced1677b212d9d6e740366"
  },
  {
    "name": "a fixed OTLP endpoint",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "llm_call",
          "output_key": "o"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        }
      ],
      "flow_config": {
        "telemetry": {
          "enabled": true,
          "otlp_endpoint": "http://collector:4318/v1/traces",
          "project": "team/a b"
        }
      }
    },
    "contains": [
      "    _endpoint = 'http://collector:4318/v1/traces'",
      "    # project: team/a b"
    ],
    "warnings": [],
    "sha256": "941e43d6402c2ae8142abd0ec4cf84664364d9bac31bced3aa2b7ef2c35d0203"
  },
  {
    "name": "every condition operator, no default",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "c",
          "type": "condition",
          "branches": [
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "eq",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "neq",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "gt",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "gte",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "lt",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "lte",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "contains",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "exists",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v",
                "op": "other",
                "value": "a"
              }
            },
            {
              "target": "x",
              "condition": {}
            },
            {
              "condition": {
                "expr": "$.state.v == false"
              }
            },
            {
              "target": "x",
              "condition": {
                "expr": "$.state.v >= 2"
              }
            }
          ]
        },
        {
          "id": "x",
          "type": "transform"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "c"
        },
        {
          "from": "c",
          "to": "x"
        }
      ]
    },
    "contains": [
      "def route_c(state: dict) -> str:\n    if _resolve(state, '$.state.v') == 'a':\n        return 'x'\n    if _resolve(state, '$.state.v') != 'a':\n        return 'x'\n    if (lambda _v: _v is not None and _v > 'a')(_resolve(state, '$.state.v')):\n        return 'x'\n    if (lambda _v: _v is not None and _v >= 'a')(_resolve(state, '$.state.v')):\n        return 'x'\n    if (lambda _v: _v is not None and _v < 'a')(_resolve(state, '$.state.v')):\n        return 'x'\n    if (lambda _v: _v is not None and _v <= 'a')(_resolve(state, '$.state.v')):\n        return 'x'\n    if 'a' in (_resolve(state, '$.state.v') or ''):\n        return 'x'\n    if _resolve(state, '$.state.v') is not None:\n        return 'x'\n    if _resolve(state, '$.state.v') == 'a':\n        return 'x'\n    if True:\n        return 'x'\n    if _resolve(state, '$.state.v') == False:\n        return '_node'\n    if _resolve(state, '$.state.v') >= 2:\n        return 'x'\n    return '__end__'\n"
    ],
    "warnings": [],
    "sha256": "4a95466f5fd9b9bbc80e2d4288625b9b2cc022ec6473f293d683d68a1ead04b5"
  },
  {
    "name": "compound expressions",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "c",
          "type": "condition",
          "default_target": "x",
          "branches": [
            {
              "target": "x",
              "condition": {
                "expr": "$.state.a != null && $.items[0] > 1 || $.state.b == 'null'"
              }
            }
          ]
        },
        {
          "id": "x",
          "type": "transform"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "c"
        },
        {
          "from": "c",
          "to": "x"
        }
      ]
    },
    "contains": [
      "def route_c(state: dict) -> str:\n    if _resolve(state, '$.state.a') != None and _resolve(state, '$.items[0]') > 1 or _resolve(state, '$.state.b') == 'null':\n        return 'x'\n    return 'x'  # default_target"
    ],
    "warnings": [],
    "sha256": "2ac92c4e37939380c14aeabcd29c3ec8f26ef694678f94b9b9c62ea36a0e7636"
  },
  {
    "name": "a default target and no branches",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "c",
          "type": "condition",
          "default_target": "x"
        },
        {
          "id": "x",
          "type": "transform"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "c"
        },
        {
          "from": "c",
          "to": "x"
        }
      ]
    },
    "contains": [
      "    _order = ['c', 'x']\n    _due = {'c'}\n    _runs: dict = {}\n    while _due:\n        _node = min(_due, key=_order.index)\n        _due.remove(_node)\n        _runs[_node] = _runs.get(_node, 0) + 1\n        if _runs[_node] > 25:\n            raise RuntimeError(f'step {_node} ran 25 times: the flow loops without end')\n        if _node == 'c':\n            _route_c = route_c(state)\n            if _route_c == 'x':\n                _due |= {'x'}\n        elif _node == 'x':\n            state = {**state, **(await _exec_node('x', node_x, state, on_node_start, on_node_done))}\n\n\n"
    ],
    "warnings": [],
    "sha256": "765a44f5d6d55b2d941f7bdb547bdcbca8fdb00bed01188b5d1bde8d5adcb2ba"
  },
  {
    "name": "condition branches that meet again",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "c",
          "type": "condition",
          "default_target": "y",
          "branches": [
            {
              "target": "x"
            },
            {
              "target": ""
            }
          ]
        },
        {
          "id": "x",
          "type": "transform"
        },
        {
          "id": "y",
          "type": "transform"
        },
        {
          "id": "z",
          "type": "transform"
        }
      ],
      "edges": [
        {
          "source": "in",
          "target": "c"
        },
        {
          "from": "x",
          "to": "z"
        },
        {
          "from": "y",
          "to": "z"
        },
        {
          "from": "z",
          "to": "in"
        }
      ]
    },
    "contains": [
      "    _order = ['c', 'x', 'y', 'z']\n    _due = {'c'}\n    _runs: dict = {}\n    while _due:\n        _node = min(_due, key=_order.index)\n        _due.remove(_node)\n        _runs[_node] = _runs.get(_node, 0) + 1\n        if _runs[_node] > 25:\n            raise RuntimeError(f'step {_node} ran 25 times: the flow loops without end')\n        if _node == 'c':\n            _route_c = route_c(state)\n            if _route_c == 'x':\n                _due |= {'x'}\n            elif _route_c == 'y':\n                _due |= {'y'}\n        elif _node == 'x':\n            state = {**state, **(await _exec_node('x', node_x, state, on_node_start, on_node_done))}\n            _due |= {'z'}\n        elif _node == 'y':\n            state = {**state, **(await _exec_node('y', node_y, state, on_node_start, on_node_done))}\n            _due |= {'z'}\n        elif _node == 'z':\n            state = {**state, **(await _exec_node('z', node_z, state, on_node_start, on_node_done))}\n            _due |= {'c'}\n\n\n"
    ],
    "warnings": [],
    "sha256": "34bc8021d49cc155317be7ec96d05604553b3bf71061af2d3cd0a667039e0241"
  },
  {
    "name": "transforms",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "transform",
          "mode": "fn_ref",
          "fn_ref": "utils.text"
        },
        {
          "id": "b",
          "type": "transform",
          "mode": "fn_ref",
          "fn_ref": "pkg:mod:fn"
        },
        {
          "id": "c",
          "type": "transform",
          "mapping": [
            {
              "from": "$.state.a",
              "to": "b"
            },
            {
              "to": "$.state.c"
            }
          ]
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        },
        {
          "from": "a",
          "to": "b"
        },
        {
          "from": "b",
          "to": "c"
        }
      ]
    },
    "contains": [
      "    # fn_ref: utils.text\n    import importlib\n    _mod  = importlib.import_module('utils.text')\n    _fn   = _mod.__dict__['transform']\n    _res  = _fn(dict(state))",
      "    # fn_ref: pkg:mod:fn\n    import importlib\n    _mod  = importlib.import_module('pkg:mod')\n    _fn   = _mod.__dict__['fn']\n    _res  = _fn(dict(state))",
      "    out: dict = {}\n    out['b'] = _resolve(state, '$.state.a')\n    out['c'] = _resolve(state, '')\n    return out"
    ],
    "warnings": [],
    "sha256": "079e2d98ced99e4d590db3d826cac338ddf5341a7ceb9c597b61aea0191b296b"
  },
  {
    "name": "parallel_join with append",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "fork",
          "type": "parallel_fork"
        },
        {
          "id": "a",
          "type": "transform"
        },
        {
          "id": "b",
          "type": "transform"
        },
        {
          "id": "join",
          "type": "parallel_join",
          "join_reducer": "append",
          "join_fn_ref": "",
          "output_key": "all"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "fork"
        },
        {
          "from": "fork",
          "to": "a"
        },
        {
          "from": "fork",
          "to": "b"
        },
        {
          "from": "a",
          "to": "join"
        },
        {
          "from": "b",
          "to": "join"
        }
      ]
    },
    "contains": [
      "    # parallel_fork \u2192 asyncio.gather for branches: ['a', 'b']\n    _par_results = await asyncio.gather(_exec_node('a', node_a, state, on_node_start, on_node_done), _exec_node('b', node_b, state, on_node_start, on_node_done))\n    for _r in _par_results:\n        state = {**state, **_r}",
      "    # parallel_join: reducer='append'\n    state = {**state, 'all': [v for v in state.values() if v is not None]}\n\n"
    ],
    "warnings": [],
    "sha256": "fd6995c784d0e9f51a986508068e586400e678125168f474b53579673ac2a336"
  },
  {
    "name": "parallel_join with fn_ref m.join",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "fork",
          "type": "parallel_fork"
        },
        {
          "id": "a",
          "type": "transform"
        },
        {
          "id": "b",
          "type": "transform"
        },
        {
          "id": "join",
          "type": "parallel_join",
          "join_reducer": "fn_ref",
          "join_fn_ref": "m.join",
          "output_key": "all"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "fork"
        },
        {
          "from": "fork",
          "to": "a"
        },
        {
          "from": "fork",
          "to": "b"
        },
        {
          "from": "a",
          "to": "join"
        },
        {
          "from": "b",
          "to": "join"
        }
      ]
    },
    "contains": [
      "    # parallel_fork \u2192 asyncio.gather for branches: ['a', 'b']\n    _par_results = await asyncio.gather(_exec_node('a', node_a, state, on_node_start, on_node_done), _exec_node('b', node_b, state, on_node_start, on_node_done))\n    for _r in _par_results:\n        state = {**state, **_r}",
      "    # parallel_join: reducer='fn_ref'\n    import importlib as _ilib\n    _join_fn = _ilib.import_module('m.join').__dict__['join']\n    state = {**state, 'all': _join_fn(list(state.values()))}"
    ],
    "warnings": [],
    "sha256": "0612230d20a66fa9a87e3466ddcba5c082655c8e07587720a086e23925113b62"
  },
  {
    "name": "parallel_join with fn_ref pkg.m:f",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "fork",
          "type": "parallel_fork"
        },
        {
          "id": "a",
          "type": "transform"
        },
        {
          "id": "b",
          "type": "transform"
        },
        {
          "id": "join",
          "type": "parallel_join",
          "join_reducer": "fn_ref",
          "join_fn_ref": "pkg.m:f",
          "output_key": "all"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "fork"
        },
        {
          "from": "fork",
          "to": "a"
        },
        {
          "from": "fork",
          "to": "b"
        },
        {
          "from": "a",
          "to": "join"
        },
        {
          "from": "b",
          "to": "join"
        }
      ]
    },
    "contains": [
      "    # parallel_fork \u2192 asyncio.gather for branches: ['a', 'b']\n    _par_results = await asyncio.gather(_exec_node('a', node_a, state, on_node_start, on_node_done), _exec_node('b', node_b, state, on_node_start, on_node_done))\n    for _r in _par_results:\n        state = {**state, **_r}",
      "    # parallel_join: reducer='fn_ref'\n    import importlib as _ilib\n    _join_fn = _ilib.import_module('pkg.m').__dict__['f']\n    state = {**state, 'all': _join_fn(list(state.values()))}"
    ],
    "warnings": [],
    "sha256": "259c3a0f30ba30e382ba221f4a4c72b11d5cc3e7857be5ef2d46073ac8769a71"
  },
  {
    "name": "parallel_join with merge",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "fork",
          "type": "parallel_fork"
        },
        {
          "id": "a",
          "type": "transform"
        },
        {
          "id": "b",
          "type": "transform"
        },
        {
          "id": "join",
          "type": "parallel_join",
          "join_reducer": "merge",
          "join_fn_ref": "",
          "output_key": "all"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "fork"
        },
        {
          "from": "fork",
          "to": "a"
        },
        {
          "from": "fork",
          "to": "b"
        },
        {
          "from": "a",
          "to": "join"
        },
        {
          "from": "b",
          "to": "join"
        }
      ]
    },
    "contains": [
      "    # parallel_fork \u2192 asyncio.gather for branches: ['a', 'b']\n    _par_results = await asyncio.gather(_exec_node('a', node_a, state, on_node_start, on_node_done), _exec_node('b', node_b, state, on_node_start, on_node_done))\n    for _r in _par_results:\n        state = {**state, **_r}",
      "    # parallel_join: reducer='merge'\n    state = {**state, 'all': dict(state)}\n\n"
    ],
    "warnings": [],
    "sha256": "7a51f0ff73b891c84df7baf9a2247b5c736e169ec6763edb80e522e0dd0bc9fd"
  },
  {
    "name": "retries around structured output",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "llm_call",
          "output_key": "o",
          "structured_output": {
            "type": "object"
          },
          "fail_branch": {
            "target": "in",
            "retry": {
              "max_attempts": 2
            }
          }
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        }
      ]
    },
    "contains": [
      "    for _attempt in range(2):\n        try:\n            kernel = _make_kernel('gpt-4o-mini')\n            prompt = _render(\"\"\"{{$.state.input}}\"\"\", state)\n            history = ChatHistory()\n            history.add_message(ChatMessageContent(\n                role=AuthorRole.SYSTEM, content=\"\"\"You are a helpful assistant.\"\"\"))\n            history.add_message(ChatMessageContent(\n                role=AuthorRole.USER, content=prompt))\n            svc = kernel.get_service()\n            settings = svc.get_prompt_execution_settings_class()()\n            "
    ],
    "warnings": [
      "llm_call 'a': fail_branch.target='in' \u2192 retry wrapper emitted"
    ],
    "sha256": "a36786002213d7e17cde2f8ddf83ada0d5f7bf7883471e3e373dadc4c73481fc"
  },
  {
    "name": "line breaks Python knows inside a prompt",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "hitl_breakpoint",
          "prompt": "one\r\ntwo\rthree\u000bfour\ffive\u001csix\u0085seven\u2028eight\u2029nine\n \t\n\\ ten\""
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        }
      ]
    },
    "contains": [
      "prompt=_render('one\\r\\ntwo\\rthree\\x0bfour\\x0cfive\\x1csix\\x85seven\\u2028eight\\u2029nine\\n \\t\\n\\\\ ten\"', state),"
    ],
    "warnings": [],
    "sha256": "20b37ccf655320037b442cce95fc45f6ad2a7f9f2c3cb1cf37b15f32aff557d0"
  },
  {
    "name": "text repr() escapes",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "memory_write",
          "store_id": "s",
          "key_expr": "k",
          "value_expr": "v"
        },
        {
          "id": "c",
          "type": "condition",
          "default_target": "a",
          "branches": [
            {
              "target": "a",
              "condition": {
                "expr": "$.v",
                "value": "\u00e9\u00a0\u200b\u00ad\udb40\udc01\ud7ff\u0000\u007f"
              }
            }
          ]
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        },
        {
          "from": "a",
          "to": "c"
        }
      ],
      "state_schema": {
        "required": [
          "q\u3000",
          "it's",
          "2",
          "1"
        ],
        "properties": {
          "2": {
            "type": "integer"
          }
        }
      }
    },
    "contains": [
      "    if _resolve(state, '$.v') == '\u00e9\\xa0\\u200b\\xad\\U000e0001\\ud7ff\\x00\\x7f':",
      "    _inputs = {'q\\u3000': '<str>', \"it's\": '<str>', '2': '<integer>', '1': '<str>'}"
    ],
    "warnings": [],
    "sha256": "d6e830baf815e46024ae9e45b27afab73024385c6222980887a0a697f7b490ec"
  },
  {
    "name": "numbers",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "memory_read",
          "store_id": "s",
          "retrieval_mode": "semantic",
          "min_score": 1,
          "top_k": 3
        },
        {
          "id": "b",
          "type": "memory_read",
          "store_id": "s",
          "retrieval_mode": "semantic",
          "min_score": 1e-05
        },
        {
          "id": "c",
          "type": "memory_read",
          "store_id": "q",
          "retrieval_mode": "semantic"
        },
        {
          "id": "d",
          "type": "llm_call",
          "output_key": "o",
          "model_params": {
            "temperature": 1e-05,
            "max_tokens": null
          }
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        },
        {
          "from": "a",
          "to": "b"
        },
        {
          "from": "b",
          "to": "c"
        },
        {
          "from": "c",
          "to": "d"
        }
      ],
      "memory_stores": {
        "s": {},
        "q": {
          "backend": "qdrant"
        }
      }
    },
    "contains": [
      "    # filter: min_score=1",
      "    # filter: min_score=1e-05",
      "        min_score=0.0,",
      "    settings.temperature = 1e-05",
      "    settings.max_tokens  = None"
    ],
    "warnings": [],
    "sha256": "fdadd60ef06ab661d61968db3c1bcbed6db4b7b320768ecf66c4766ed44e6877"
  },
  {
    "name": "harness settings",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "a",
          "type": "gather_evidence",
          "harness_config": {
            "source_tool": "web",
            "reliability_override": "LOW"
          }
        },
        {
          "id": "b",
          "type": "verification_gate",
          "harness_config": {
            "enabled_layers": [
              "b",
              "a",
              "b"
            ]
          }
        },
        {
          "id": "c",
          "type": "verification_gate",
          "harness_config": {
            "enabled_layers": []
          }
        },
        {
          "id": "d",
          "type": "recovery_node",
          "harness_config": {
            "read_only": true
          }
        },
        {
          "id": "e",
          "type": "process_concept"
        },
        {
          "id": "g",
          "type": "control_state",
          "harness_config": "unused"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "a"
        },
        {
          "from": "a",
          "to": "b"
        },
        {
          "from": "b",
          "to": "c"
        },
        {
          "from": "c",
          "to": "d"
        },
        {
          "from": "d",
          "to": "e"
        },
        {
          "from": "e",
          "to": "g"
        }
      ],
      "harness_meta": {
        "enabled": true
      }
    },
    "contains": [
      "        _ev_reliability = 'LOW'",
      "        _enabled_layers = {'b', 'a'}",
      "        _enabled_layers = set()",
      "            _harness_state.process_concept_id = ''",
      "# \u2500\u2500\u2500 Harness state \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500"
    ],
    "warnings": [],
    "sha256": "811965492304d136b6ff4dc4692855e11d285462732d9bc75f50944d66c66d01"
  },
  {
    "name": "names that exist on every JavaScript object",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "constructor",
          "type": "toString"
        },
        {
          "id": "t",
          "type": "tool_invoke",
          "tool_id": "constructor"
        },
        {
          "id": "c",
          "type": "condition",
          "branches": [
            {
              "target": "t",
              "condition": {
                "expr": "$.a",
                "op": "constructor",
                "value": 1
              }
            }
          ]
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "constructor"
        },
        {
          "from": "constructor",
          "to": "t"
        },
        {
          "from": "t",
          "to": "c"
        }
      ],
      "tools": {}
    },
    "contains": [
      "async def node_constructor(state: dict) -> dict:",
      "    result = await None(**{'query': str(state)})",
      "    if _resolve(state, '$.a') == 1:"
    ],
    "warnings": [
      "Unknown node type 'toString' for 'constructor' \u2014 stub node emitted",
      "tool_invoke 't': tool_id='constructor' not in tools registry \u2014 stub emitted"
    ],
    "sha256": "450f769bf355eebbeca9da361e626e6b60cec57f4c4292bdc2ec956a8dd91d46"
  },
  {
    "name": "extra tool implementations",
    "spec": {
      "id": "f",
      "nodes": [
        {
          "id": "in",
          "type": "input"
        },
        {
          "id": "t",
          "type": "tool_invoke",
          "tool_id": "web_search"
        },
        {
          "id": "u",
          "type": "tool_invoke",
          "tool_id": "mine"
        }
      ],
      "edges": [
        {
          "from": "in",
          "to": "t"
        },
        {
          "from": "t",
          "to": "u"
        }
      ],
      "tools": {
        "web_search": {},
        "mine": {}
      }
    },
    "contains": [
      "from my_search import search",
      "    async def web_search(self, query: str) -> str:\n        return search(query)",
      "    async def mine(self, query: str) -> str:\n        q = query\n        return q"
    ],
    "warnings": [],
    "sha256": "30f2528cee9ed6266450ad47227cb2ec2e51b78dd645d0253c70fbd57206e447",
    "extra": {
      "web_search": [
        "from my_search import search",
        [
          "return search(query)"
        ]
      ],
      "mine": [
        null,
        [
          "q = query",
          "return q"
        ]
      ]
    }
  }
]

const WRONG: Record<string, RawSpec> = {
  "tool_approval=human without an agent_ref string": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "a",
        "type": "agent_role",
        "config": {
          "agent_ref": null,
          "tool_approval": "human"
        }
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "a"
      }
    ]
  },
  "a prompt that is not text": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "a",
        "type": "llm_call",
        "prompt_template": 5
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "a"
      }
    ]
  },
  "a config that is not an object": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "a",
        "type": "agent_role",
        "config": "x"
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "a"
      }
    ]
  },
  "an agent without an id": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      }
    ],
    "edges": [],
    "agents": [
      {
        "role": "r"
      }
    ]
  },
  "a tool that is not an object": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      }
    ],
    "edges": [],
    "tools": {
      "t": "x"
    }
  },
  "a mapping of strings": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "a",
        "type": "transform",
        "mapping": [
          "x"
        ]
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "a"
      }
    ]
  },
  "a branch that is not an object": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "c",
        "type": "condition",
        "branches": [
          "x"
        ]
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "c"
      }
    ]
  },
  "a list as an edge end": {
    "id": "f",
    "nodes": [
      {
        "id": "a",
        "type": "input"
      }
    ],
    "edges": [
      {
        "from": [
          "a"
        ],
        "to": "a"
      }
    ]
  },
  "debate agents given as an object": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "a",
        "type": "agent_debate",
        "config": {
          "agents": {
            "x": "y"
          }
        }
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "a"
      }
    ]
  },
  "harness settings that are not an object": {
    "id": "f",
    "nodes": [
      {
        "id": "in",
        "type": "input"
      },
      {
        "id": "a",
        "type": "world_model",
        "harness_config": "x"
      }
    ],
    "edges": [
      {
        "from": "in",
        "to": "a"
      }
    ]
  }
}

describe('Microsoft Agent Framework output equals the Python adapter', () => {
  it.each(CASES)('$name', ({ spec, contains, warnings, sha256, extra }) => {
    const result = compileMaf(spec, extra as Record<string, MafToolImpl> | undefined)
    for (const part of contains) expect(result.code).toContain(part)
    expect(result.warnings).toEqual(warnings)
    expect(createHash('sha256').update(result.code, 'utf8').digest('hex')).toBe(sha256)
  })

  it('leaves the given spec as it was', () => {
    const spec = structuredClone(CASES[2]!.spec)
    compileMaf(spec)
    expect(spec).toEqual(CASES[2]!.spec)
  })

  it('makes Python identifiers', () => {
    expect(['9a-b c', '123', 'é_1', ''].map(safeId)).toEqual(['a_b_c', '_node', 'é_1', '_node'])
  })
})

describe('values the Python compiler raises on', () => {
  it.each(Object.entries(WRONG))('%s', (_name, spec) => {
    expect(() => compileMaf(spec)).toThrow(SpecError)
  })
})

describe('a fork that leads to two joins', () => {
  // Python picks one from a set, so its output differs between runs; here it is the first in node order.
  const node = (id: string, type: string) => ({ id, type })
  const edge = (from: string, to: string) => ({ from, to })
  const spec = (first: string, second: string): RawSpec => ({
    id: 'f',
    nodes: [node('in', 'input'), node('fork', 'parallel_fork'), node('a', 'transform'), node('b', 'transform'), { ...node(first, 'parallel_join'), output_key: first }, { ...node(second, 'parallel_join'), output_key: second }],
    edges: [edge('in', 'fork'), edge('fork', 'a'), edge('fork', 'b'), edge('a', 'x'), edge('b', 'y')],
  })

  it.each([['x', 'y'], ['y', 'x']])('continues at %s when it is written before %s', (first, second) => {
    const { code } = compileMaf(spec(first, second))
    expect(code.match(/state = \{\*\*state, '\w'/g)).toEqual([`state = {**state, '${first}'`])
  })
})
