/**
 * Offline sanity check for prisma/schema.prisma.
 *
 * `prisma validate` needs to download a query engine binary, which isn't always
 * possible in a locked-down CI/sandbox network. This script covers the mistakes
 * that actually bite in practice:
 *   - unbalanced braces
 *   - a field typed as a model/enum that was never declared
 *   - a relation pointing at a model that has no matching back-relation
 *   - @relation(fields: [...]) referencing a field that doesn't exist on the model
 *   - duplicate model/enum names
 *
 * Run: node scripts/check-schema.js
 */
const fs = require("fs");
const path = require("path");

const SCALARS = new Set([
  "String", "Boolean", "Int", "BigInt", "Float", "Decimal",
  "DateTime", "Json", "Bytes", "Unsupported",
]);

const schemaPath = path.join(__dirname, "..", "prisma", "schema.prisma");
const raw = fs.readFileSync(schemaPath, "utf8");

const errors = [];
const warnings = [];

// --- brace balance -------------------------------------------------------
let depth = 0;
raw.split("\n").forEach((line, i) => {
  const code = line.replace(/\/\/.*$/, "");
  for (const ch of code) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (depth < 0) errors.push(`Line ${i + 1}: unexpected closing brace`);
  }
});
if (depth !== 0) errors.push(`Unbalanced braces: depth ends at ${depth}`);

// --- collect blocks ------------------------------------------------------
const blockRe = /^(model|enum|generator|datasource|type)\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
const models = new Map();
const enums = new Map();
let m;
while ((m = blockRe.exec(raw)) !== null) {
  const [, kind, name, body] = m;
  if (kind === "model") {
    if (models.has(name)) errors.push(`Duplicate model: ${name}`);
    models.set(name, body);
  } else if (kind === "enum") {
    if (enums.has(name)) errors.push(`Duplicate enum: ${name}`);
    enums.set(name, body);
  }
}

if (models.size === 0) errors.push("No models parsed — check block formatting.");

// --- parse fields --------------------------------------------------------
/** @returns {{name:string,type:string,isList:boolean,raw:string,line:string}[]} */
function parseFields(body) {
  const fields = [];
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("@@")) continue;
    const fm = trimmed.match(/^(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/);
    if (!fm) continue;
    fields.push({
      name: fm[1],
      type: fm[2],
      isList: !!fm[3],
      optional: !!fm[4],
      attrs: fm[5] || "",
      line: trimmed,
    });
  }
  return fields;
}

const parsed = new Map();
for (const [name, body] of models) parsed.set(name, parseFields(body));

// --- check types exist ---------------------------------------------------
for (const [modelName, fields] of parsed) {
  const fieldNames = new Set(fields.map((f) => f.name));

  for (const f of fields) {
    if (SCALARS.has(f.type) || enums.has(f.type) || models.has(f.type)) {
      // ok
    } else {
      errors.push(`${modelName}.${f.name}: unknown type "${f.type}"`);
    }

    // @relation(fields: [a, b]) must reference real scalar fields on this model
    const relFields = f.attrs.match(/fields:\s*\[([^\]]*)\]/);
    if (relFields) {
      for (const ref of relFields[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!fieldNames.has(ref)) {
          errors.push(`${modelName}.${f.name}: @relation fields references missing field "${ref}"`);
        }
      }
    }

    // @relation(references: [x]) must reference real fields on the target model
    const relRefs = f.attrs.match(/references:\s*\[([^\]]*)\]/);
    if (relRefs && models.has(f.type)) {
      const targetFields = new Set(parsed.get(f.type).map((tf) => tf.name));
      for (const ref of relRefs[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!targetFields.has(ref)) {
          errors.push(`${modelName}.${f.name}: references missing field "${f.type}.${ref}"`);
        }
      }
    }
  }
}

// --- check both sides of every relation exist ----------------------------
for (const [modelName, fields] of parsed) {
  for (const f of fields) {
    if (!models.has(f.type)) continue;
    if (f.type === modelName) continue; // self-relations are checked loosely

    const relName = (f.attrs.match(/@relation\(\s*"([^"]+)"/) || [])[1];
    const targetFields = parsed.get(f.type);
    const back = targetFields.filter((tf) => {
      if (tf.type !== modelName) return false;
      if (relName) {
        const tRel = (tf.attrs.match(/@relation\(\s*"([^"]+)"/) || [])[1];
        return tRel === relName;
      }
      return true;
    });

    if (back.length === 0) {
      errors.push(
        `${modelName}.${f.name} -> ${f.type}: no matching back-relation on ${f.type}` +
          (relName ? ` for relation "${relName}"` : "")
      );
    }
  }
}

// --- report --------------------------------------------------------------
console.log(`Parsed ${models.size} models, ${enums.size} enums from prisma/schema.prisma`);
for (const w of warnings) console.warn(`  warn: ${w}`);

if (errors.length) {
  console.error(`\n${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log("Schema looks structurally sound.");
