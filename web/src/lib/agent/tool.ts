import { z } from "zod";

// A tool, as the CRM defines one and as the MCP endpoint serves it.
//
// The shape mirrors what the Agent SDK's `tool()` produced, on purpose: the
// SDK was the first runtime behind this and crm-tools.ts was written against
// it. Keeping the signature means the tool definitions did not change when
// the runtime did.

export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

export type ToolDef = {
  name: string;
  description: string;
  /** The raw zod shape. Validation and the JSON schema both derive from it. */
  shape: z.ZodRawShape;
  handler: (args: Record<string, unknown>) => Promise<ToolResult>;
  /** Read-only tools may run in parallel with one another. */
  readOnly: boolean;
};

export function tool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>,
  extras?: { annotations?: { readOnlyHint?: boolean } },
): ToolDef {
  return {
    name,
    description,
    shape,
    // Validation happens at the endpoint; by the time the handler runs the
    // arguments are the parsed, typed object the schema describes.
    handler: handler as ToolDef["handler"],
    readOnly: extras?.annotations?.readOnlyHint === true,
  };
}

/** What `tools/list` advertises: the schema the model reads. */
export function toolSchema(def: ToolDef) {
  // Input mode, so a field the model may omit is not listed as required.
  const { $schema: _, ...schema } = z.toJSONSchema(z.object(def.shape), {
    io: "input",
    unrepresentable: "any",
  });
  return {
    name: def.name,
    description: def.description,
    inputSchema: schema,
    annotations: { readOnlyHint: def.readOnly },
  };
}

/** Validates and runs. A bad argument is a result, not a thrown error, so
 * the model reads what was wrong and corrects the call. */
export async function callTool(
  def: ToolDef,
  args: unknown,
): Promise<ToolResult> {
  const parsed = z.object(def.shape).safeParse(args ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`)
      .join(" ; ");
    return {
      content: [{ type: "text", text: `Arguments invalides — ${issues}` }],
      isError: true,
    };
  }
  return def.handler(parsed.data);
}
