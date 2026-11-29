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
    "sha256": "95f47902ed355d54d6fa2c469411da4cc85ae56980844800d5c27bf809fba755"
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
    "sha256": "c88cb9e3f0ccf0ff452a314cec40d97a3ba359e98aac8eb10502d3799677710b"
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
    "sha256": "92ce2268e5c301cd0aeedb1d90d3b225959a5efd6e049ee3fff40c5de92b127c"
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
    "sha256": "c61377ac5b97c26f01ce6c8c2a9fbe25f34b27ad6e47a8601d725f28532ce9cb"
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
    "sha256": "19efa99cf4a8fc65b3be1255cef5e9f8c6a92334c68bd27a4066cac9af264c8b"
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
    "sha256": "9aef47fbcca36b35286b470e3999677ba29c05c0a7d57dbd51efe727495daa7a"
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
    "sha256": "255874e9ea3004a584c8d170b188abb60dbe8e7336b372d18e684cb035d38c96"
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
    "sha256": "1c69d87886ae55221f0536831ae865c1cdad1b37aa98d69112bab01ad68b1d05"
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
    "sha256": "185328ddf52104f77b01737aae97c7cd772720bd1fb86c39d0f12fcd01ccb56f"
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
    "sha256": "93033117843212733903340df9f0919b60148ec02cc6d5a178b1491e7b02a61d"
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
    "sha256": "ae8d8c55d133fea177a75b03a71aeb036060b1b1cfe79d9e30c8bb0a369e5bf4"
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
    "sha256": "1285fe053bbe5b2efd9ec4c189b5b66a7f9b7ea91b296433e0f36c4dcd1c6857"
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
    "sha256": "6a949a3245a997fd6c254d073d902e45a551ee26874cd577537602957e8577ab"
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
    "sha256": "1b6d88674c3ed8d07a9674d6cde61223762fbeb2665f04cbf7550bf6484fcc3c"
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
    "sha256": "1dc1e20c9199c6b04d21a2c1ded3af1aadc8b9485344b4e52503d2c6887ecef0"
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
    "sha256": "3266b67c60e9359e0a975def1e45243d9cb37e8a8bbc19225a52bcf813064281"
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
    "sha256": "d5509797e4db4f87eb21e25e4ed24e8e7e3352733bd8a89d20343e913d566aa7"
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
    "sha256": "cfbf8575297874089f518d0d723a01880de8d32b7ff22e5a3d7a3b85adcdc16c"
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
    "sha256": "03fb1a3da101558334ee1d50e9f2d622402c58cc2dad9e527a57304d2651200c"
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
    "sha256": "79e226602615e31b469a7b08489a0092db4f078834e91379262a661110765507"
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
    "sha256": "f7758d6d6fad12dfdb76d414373ed9ae1f13cfb0459641e98c15ae746725a6be"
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
    "sha256": "8e8780ec05db5579151f132d72c96a9ea13f6764654d5a5debd6cd6f29113f03"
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
    "sha256": "7e7026dc8461f037b11a941940400a79db95498e876c991e9d263ea4837c2ce1",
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
