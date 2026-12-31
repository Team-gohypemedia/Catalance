// A strict fake Prisma client for tests (round 6, R2): it reads backend/prisma/schema.prisma and refuses
// every field, relation, filter or orderBy that the model does not have, the way the real client does
// ("Unknown field `name` for select statement on model `WhatsAppLead`"). The ordinary fakes accept any
// field, so a query that only fails on the real database passes them.
//
//   createStrictDb({ rows: { whatsAppLeadEvent: [...] }, writes }) → a client with every model of the schema
//     find* / count return the rows given for the model (no filtering: the test is about the query shape),
//     create / update / upsert / delete* check the data and record the call in `writes`.
//   validateArgs(modelName, args) → throws like Prisma on an unknown field (exported for direct tests)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(here, "../../../../../prisma/schema.prisma");

/** { ModelName: { fieldName: { type, relation: boolean, list: boolean } } } */
export const readSchema = (text = fs.readFileSync(SCHEMA_PATH, "utf8")) => {
  const models = {};
  const blocks = [...text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)];
  for (const [, name, body] of blocks) {
    const fields = {};
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.replace(/\/\/.*$/, "").trim();
      if (!line || line.startsWith("@@")) continue;
      const match = /^(\w+)\s+(\w+)(\[\])?(\?)?/.exec(line);
      if (!match) continue;
      fields[match[1]] = { type: match[2], list: Boolean(match[3]) };
    }
    models[name] = fields;
  }
  for (const fields of Object.values(models)) {
    for (const field of Object.values(fields)) field.relation = Boolean(models[field.type]);
  }
  return models;
};

const SCALAR_FILTERS = new Set([
  "equals", "in", "notIn", "lt", "lte", "gt", "gte", "not", "contains", "startsWith", "endsWith", "mode",
  "has", "hasSome", "hasEvery", "isEmpty", "path", "array_contains", "array_starts_with", "array_ends_with", "string_contains", "string_starts_with", "string_ends_with",
]);
const LIST_RELATION_FILTERS = new Set(["some", "every", "none"]);
const ONE_RELATION_FILTERS = new Set(["is", "isNot"]);

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

const unknown = (key, where, model) => {
  const error = new Error(`Unknown field \`${key}\` for ${where} on model \`${model}\`.`);
  error.name = "PrismaClientValidationError";
  return error;
};

export const createValidator = (models) => {
  const fieldOf = (model, key, where) => {
    const field = models[model]?.[key];
    if (!field) throw unknown(key, where, model);
    return field;
  };

  const checkSelect = (model, select, where = "select statement") => {
    if (!isMap(select)) return;
    for (const [key, value] of Object.entries(select)) {
      if (key === "_count") continue;
      const field = fieldOf(model, key, where);
      if (field.relation && isMap(value)) checkNested(field.type, value);
      else if (!field.relation && isMap(value)) throw unknown(key, `${where} (a plain field takes true or false)`, model);
    }
  };

  const checkNested = (model, args) => {
    if (args.select) checkSelect(model, args.select);
    if (args.include) checkInclude(model, args.include);
    if (args.where) checkWhere(model, args.where);
    if (args.orderBy) checkOrderBy(model, args.orderBy);
  };

  const checkInclude = (model, include) => {
    if (!isMap(include)) return;
    for (const [key, value] of Object.entries(include)) {
      if (key === "_count") continue;
      const field = fieldOf(model, key, "include statement");
      if (!field.relation) throw unknown(key, "include statement (not a relation)", model);
      if (isMap(value)) checkNested(field.type, value);
    }
  };

  const checkWhere = (model, where) => {
    if (Array.isArray(where)) return where.forEach((item) => checkWhere(model, item));
    if (!isMap(where)) return;
    for (const [key, value] of Object.entries(where)) {
      if (key === "AND" || key === "OR" || key === "NOT") {
        checkWhere(model, value);
        continue;
      }
      const field = fieldOf(model, key, "where filter");
      if (field.relation) {
        if (!isMap(value)) continue;
        const filters = field.list ? LIST_RELATION_FILTERS : ONE_RELATION_FILTERS;
        const keys = Object.keys(value);
        if (keys.length && keys.every((name) => filters.has(name))) for (const name of keys) checkWhere(field.type, value[name]);
        else if (!field.list) checkWhere(field.type, value);
        else throw unknown(keys[0], "where filter of a list relation (use some, every or none)", model);
        continue;
      }
      if (isMap(value) && field.type !== "Json") {
        for (const name of Object.keys(value)) if (!SCALAR_FILTERS.has(name)) throw unknown(name, `where filter of \`${key}\``, model);
      }
    }
  };

  const checkOrderBy = (model, orderBy) => {
    for (const entry of Array.isArray(orderBy) ? orderBy : [orderBy]) {
      if (!isMap(entry)) continue;
      for (const [key, value] of Object.entries(entry)) {
        const field = fieldOf(model, key, "orderBy");
        if (field.relation) {
          if (isMap(value)) checkOrderBy(field.type, value);
        } else if (!(value === "asc" || value === "desc" || (isMap(value) && ["asc", "desc"].includes(value.sort)))) {
          throw unknown(key, "orderBy (asc or desc)", model);
        }
      }
    }
  };

  const checkData = (model, data) => {
    for (const item of Array.isArray(data) ? data : [data]) {
      if (!isMap(item)) continue;
      for (const key of Object.keys(item)) fieldOf(model, key, "data");
    }
  };

  return (model, args = {}) => {
    if (!models[model]) throw new Error(`No model ${model} in schema.prisma`);
    checkNested(model, args || {});
    if (args?.data) checkData(model, args.data);
    if (args?.create) checkData(model, args.create);
    if (args?.update) checkData(model, args.update);
  };
};

const delegateName = (model) => model.charAt(0).toLowerCase() + model.slice(1);

/** A client with every model of the schema; unknown fields throw like Prisma. */
export const createStrictDb = ({ rows = {}, writes = [], schema = readSchema() } = {}) => {
  const validate = createValidator(schema);
  const db = { calls: [] };
  for (const model of Object.keys(schema)) {
    const name = delegateName(model);
    const list = () => (Array.isArray(rows[name]) ? rows[name] : []);
    const read = (kind) => async (args = {}) => {
      validate(model, args);
      db.calls.push({ model: name, kind, args });
      if (kind === "count") return list().length;
      if (kind === "findMany") return list();
      return list()[0] || null;
    };
    const write = (kind) => async (args = {}) => {
      validate(model, args);
      db.calls.push({ model: name, kind, args });
      writes.push({ model: name, kind, args });
      return kind.endsWith("Many") ? { count: 1 } : { id: `${name}_written`, ...(args.data || args.create || {}) };
    };
    db[name] = {
      findMany: read("findMany"),
      findFirst: read("findFirst"),
      findUnique: read("findUnique"),
      count: read("count"),
      create: write("create"),
      update: write("update"),
      updateMany: write("updateMany"),
      upsert: write("upsert"),
      delete: write("delete"),
      deleteMany: write("deleteMany"),
    };
  }
  return db;
};

export const validateArgs = (model, args, schema = readSchema()) => createValidator(schema)(model, args);
