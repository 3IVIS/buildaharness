// The harness's view of an app's tools: each tool's effect class, read from the one tool table. Feeds the harness's derivation of which
// tools are consequential (write and execute are; outbound read-only egress is not). A tool missing from the table is treated as
// consequential by that derivation. Shared part (parts.tool_registry).

/** Every tool's effect class, by name. */
export function effectClassesOf<E extends string>(manifest: Readonly<Record<string, { effectClass: E }>>): Record<string, E> {
  return Object.fromEntries(Object.entries(manifest).map(([name, { effectClass }]) => [name, effectClass]))
}
