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
    "sha256": "61a4b87f82278e38e082571fe0e59bac600963ccf2b3a811b379cdeba15c67af"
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
    "sha256": "cb2fd00ff45db702c7996ee224df7eea3c0055198b07da00dbdf34791c44fcfa"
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
    "sha256": "8a40f5bd608e496fe716dd068387e15e6bc669ecd0b52cd13783fd5f3a8be82a"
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
    "sha256": "09c829c999f1b31ac2e36cd6de3045d0e8ca261d5964e1065ba2ce1452dfb9aa"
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
    "sha256": "26559543c9143ec6135aef1a0f641d5a038746b25fe2593db3c4f5e056a8aa13"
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
      "    # tool_approval=human \u2014 pause for approval before tool calls (ADR-001 Q29)\n    _approval = _ask_human(\n        node_id='a',\n        prompt=\"\"\"Approve tool calls for agent Senior Writer?\"\"\",\n        fields=['approved'],\n    )"
    ],
    "warnings": [],
    "sha256": "9b4713e8e3669a5d960f6390e7effda5075da3d7b9ed6f4294f785020b4ae205"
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
    "sha256": "d5b40a66e6b54fd7845a8ba94c75cb38edc7accb40dbb5deb2c9a45482e79b17"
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
    "sha256": "d2ea7793bb5c58a666a3eb15a3d50f6425f5eb743a9a4ab9e0558dd7d590bdd2"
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
    "sha256": "351c7b56e8c0583461dca44c230be381b56b401c8151ab949154fa17184a97cc"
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
    "sha256": "e9d08af0d40996541ebc6db40dc6971d1a859dc0b242ac6cfd47b807cda6eec9"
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
    "sha256": "d8f207ad8d6d426fa401e05b9f44f012b05f3abe2d27227ef1ee4c8e515d807a"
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
    "sha256": "66e5978f607fe6393b0662f461b003f614d5750c487ca2fec44daf0fb6cd9a6a"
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
    "sha256": "3cbb9690889c0947c2b65ca4333b0a61ef81ec0b0fe7d285b2933872f07c6770"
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
    "sha256": "d0c629080d5cb0b4cefa7776b902fd6f8f07995cc676b439bc2a302edb90bf38"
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
    "sha256": "8d6202c2e4a8f825ed82e9e723157ada5dcf6298f49d4a8253ae7e337fd4ff2d"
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
    "sha256": "b062bf3ab7d14926406510b6724c4f70a746aa37bdef9fb252800d109d343f28"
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
      "llm_call 'a': fail_branch.target='in' \u2192 retry wrapper emitted",
      "llm_call 'a': fail_branch.target='in' is not part of the graph \u2014 the error is raised"
    ],
    "sha256": "d262e9f9d1bf0e4a2c6ad612a6ff272be80e3c86298367537ee454aacac44a54"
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
    "sha256": "b64af3e9ea0806b5821f0a8b3dfe0e57d17385680792570e1640c752ca551965"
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
    "sha256": "4a248f4a36e0cd467660ee6e10de07d5ea52f299857ab356bf958dd246735621"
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
    "sha256": "d6c2648c14023f6b29968d7bb341fa36d3bed3f53d06281f69ee724635024688"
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
    "sha256": "bb08716a4ab1a1ab8e63f8192960f9e5887bae54601c53901ded1326e61d253e"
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
    "sha256": "a3b5bad11f3036f52193a0b2023c6b1aa22f7c3a2e4f8f8c692a72425a5b640d"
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
    "sha256": "e08bbb4e424610896f5ff4bf583b7b86f76c7860943dae23dbd59f66735e596a",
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
  const node = (id: string, type: string) => ({ id, type })
  const edge = (from: string, to: string) => ({ from, to })
  const spec: RawSpec = {
    id: 'f',
    nodes: [node('in', 'input'), node('fork', 'parallel_fork'), node('a', 'transform'), node('b', 'transform'), { ...node('x', 'parallel_join'), output_key: 'x' }, { ...node('y', 'parallel_join'), output_key: 'y' }],
    edges: [edge('in', 'fork'), edge('fork', 'a'), edge('fork', 'b'), edge('a', 'x'), edge('b', 'y')],
  }

  it('runs both, so neither branch loses its later step', () => {
    const { code } = compileMaf(spec)
    expect(code.match(/state = \{\*\*state, '\w'/g)).toEqual(["state = {**state, 'x'", "state = {**state, 'y'"])
  })
})
