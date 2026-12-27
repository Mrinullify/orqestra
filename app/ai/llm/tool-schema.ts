/**
 * Bridges our strict Zod tool schemas and what models actually send.
 * Models often write `null` for a field they mean to leave out. The provider
 * validates against the schema WE send, so that schema must allow it, and we
 * remove those nulls before the strict Zod validation on the server.
 */
import { z } from "zod";

type Json = Record<string, unknown>;

const UNNEEDED = new Set(["$schema", "additionalProperties", "minLength", "maxLength", "pattern", "default", "minItems", "maxItems"]);
const SIMPLE = new Set(["string", "number", "integer", "boolean"]);

// "input" mode keeps fields that have defaults optional for the model.
const jsonSchemaOf = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "input" }) as Json;

function nullable(node: Json): Json {
    return typeof node.type === "string" && SIMPLE.has(node.type) && !node.enum && !("const" in node)
        ? { ...node, type: [node.type, "null"] }
        : { anyOf: [node, { type: "null" }] };
}

function toProviderNode(node: unknown): unknown {
    if (Array.isArray(node)) return node.map(toProviderNode);
    if (!node || typeof node !== "object") return node;
    const source = node as Json;
    const required = new Set((source.required as string[] | undefined) ?? []);
    const output: Json = {};
    for (const [key, value] of Object.entries(source)) {
        if (key === "properties") {
            // Property NAMES are data, so never filter them as keywords.
            output.properties = Object.fromEntries(Object.entries(value as Json).map(([name, child]) => {
                const converted = toProviderNode(child) as Json;
                return [name, required.has(name) ? converted : nullable(converted)];
            }));
        } else if (!UNNEEDED.has(key)) {
            output[key] = toProviderNode(value);
        }
    }
    return output;
}

export function toProviderSchema(schema: z.ZodType): Json {
    return toProviderNode(jsonSchemaOf(schema)) as Json;
}

function strip(value: unknown, node: Json | undefined): unknown {
    if (!node || !value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((item) => strip(item, node.items as Json | undefined));

    const record = value as Json;
    const branches = (node.oneOf ?? node.anyOf) as Json[] | undefined;
    if (branches) {
        // Steps are told apart by their literal "type" field.
        const branch = branches.find((b) => (b.properties as Record<string, Json> | undefined)?.type?.const === record.type);
        return strip(value, branch);
    }
    const properties = (node.properties ?? {}) as Record<string, Json>;
    const required = new Set((node.required as string[] | undefined) ?? []);
    return Object.fromEntries(Object.entries(record)
        .filter(([key, child]) => !(child === null && key in properties && !required.has(key)))
        .map(([key, child]) => [key, strip(child, properties[key])]));
}

/** Removes nulls only from OPTIONAL fields. Required fields are left to Zod. */
export function dropNullOptionals(args: unknown, schema: z.ZodType): unknown {
    return strip(args, jsonSchemaOf(schema));
}
