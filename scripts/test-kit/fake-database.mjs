/**
 * fake-database.mjs — the API's database, in memory, for the tests.
 *
 * It reads api/prisma/schema.prisma, so it has the same tables, defaults,
 * unique fields and relations as the real one, and it refuses a field the
 * schema does not have. It answers only the Prisma calls the API makes.
 * What PostgreSQL would not take, it does not take either: a number that is
 * too big, a date that is none, and the character with code 0.
 *
 * No test ever reaches the team's database: api/src/lib/prisma.js takes the
 * client it finds on `globalThis`, and server.mjs puts this one there first.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const schema = readFileSync(new URL('../../api/prisma/schema.prisma', import.meta.url), 'utf8');
const enums = new Set([...schema.matchAll(/^enum (\w+)/gm)].map((found) => found[1]));
const lower = (name) => name[0].toLowerCase() + name.slice(1);

function readModels() {
  const models = {};
  for (const [, name, body] of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const fields = {};
    const uniques = [];
    for (const line of body.split('\n').map((text) => text.trim())) {
      const group = /^@@unique\(\[(.+?)\]\)/.exec(line);
      if (group) uniques.push(group[1].split(',').map((part) => part.trim()));
      const field = /^(\w+)\s+(\w+)(\?|\[\])?(.*)$/.exec(line);
      if (!field || line.startsWith('//')) continue;
      const [, key, type, mark, rest] = field;
      fields[key] = {
        type,
        optional: mark === '?',
        list: mark === '[]',
        isDefault: /@default\((.+?)\)(?:\s|$)/.exec(rest)?.[1],
        touched: rest.includes('@updatedAt'),
        link: /fields: \[(\w+)\], references: \[(\w+)\]/.exec(rest),
        staysAlone: rest.includes('onDelete: SetNull'),
      };
      if (/@id|@unique/.test(rest)) uniques.push([key]);
    }
    models[name] = { name, fields, uniques, rows: [] };
  }
  return models;
}

function startingValue(text) {
  if (text === undefined) return undefined;
  if (text.startsWith('cuid')) return `c${randomBytes(12).toString('hex')}`;
  if (text.startsWith('now')) return new Date();
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^\d+$/.test(text)) return Number(text);
  return text.replace(/^"|"$/g, '');
}

const value = (item) => (item instanceof Date ? item.getTime() : item);

/** Throws when PostgreSQL would refuse this value in a column of this type. */
function checkValue(type, item) {
  if (item === null || item === undefined) return;
  const right = {
    String: () => typeof item === 'string' && !item.includes('\0'),
    Int: () => Number.isInteger(item) && Math.abs(item) < 2 ** 31,
    Boolean: () => typeof item === 'boolean',
    DateTime: () => item instanceof Date && item.getUTCFullYear() > 0 && item.getUTCFullYear() < 10000,
    Bytes: () => item instanceof Uint8Array,
  }[type];
  if (right && !right()) throw new Error(`PostgreSQL does not take this ${type}`);
}

export function createFakeDatabase() {
  const models = readModels();
  const isRelation = (field) => Boolean(models[field?.type]);

  /** The rows on the other side of a relation. */
  function related(model, row, key) {
    const field = model.fields[key];
    const other = models[field.type];
    if (field.link) return other.rows.filter((item) => item[field.link[2]] === row[field.link[1]]);
    const back = Object.values(other.fields).find((item) => item.type === model.name && item.link);
    return other.rows.filter((item) => item[back.link[1]] === row[back.link[2]]);
  }

  function matches(model, row, where = {}) {
    return Object.entries(where).every(([key, wanted]) => {
      if (wanted === undefined) return true;
      if (key === 'OR') return wanted.some((part) => matches(model, row, part));
      if (key === 'NOT') return !matches(model, row, wanted);
      const field = model.fields[key];
      if (!field) {
        if (wanted && model.uniques.some((group) => group.join('_') === key)) return matches(model, row, wanted);
        throw new Error(`${model.name} has no field "${key}"`);
      }
      if (isRelation(field)) {
        const rows = related(model, row, key);
        return rows.some((item) => matches(models[field.type], item, wanted.some ?? wanted));
      }
      if (typeof wanted === 'string') checkValue(field.type, wanted);
      if (wanted && typeof wanted === 'object' && 'not' in wanted) return value(row[key]) !== value(wanted.not);
      if (wanted && typeof wanted === 'object' && 'gt' in wanted) return value(row[key]) > value(wanted.gt);
      if (wanted && typeof wanted === 'object' && 'lt' in wanted) return row[key] !== null && value(row[key]) < value(wanted.lt);
      return value(row[key]) === value(wanted);
    });
  }

  const sorted = (rows, orderBy) => {
    if (!orderBy) return rows;
    const [[key, way]] = Object.entries(orderBy);
    return [...rows].sort((a, b) => (value(a[key]) - value(b[key])) * (way === 'desc' ? -1 : 1));
  };

  function shape(model, row, { select, include } = {}) {
    if (!row) return null;
    const out = {};
    for (const [key, field] of Object.entries(model.fields)) {
      if (!isRelation(field) && (!select || select[key])) out[key] = row[key];
    }
    for (const [key, wanted] of Object.entries(select ?? include ?? {})) {
      if (key === '_count') {
        out._count = Object.fromEntries(Object.keys(wanted.select).map((name) => [name, related(model, row, name).length]));
        continue;
      }
      const field = model.fields[key];
      if (!field) throw new Error(`${model.name} has no field "${key}"`);
      if (!wanted || !isRelation(field)) continue;
      const options = wanted === true ? {} : wanted;
      const other = models[field.type];
      const rows = sorted(related(model, row, key).filter((item) => matches(other, item, options.where)), options.orderBy)
        .map((item) => shape(other, item, options));
      out[key] = field.list ? rows : rows[0] ?? null;
    }
    return out;
  }

  function checkUnique(model, row) {
    for (const group of model.uniques) {
      if (group.some((key) => row[key] === null || row[key] === undefined)) continue;
      if (model.rows.some((item) => item !== row && group.every((key) => item[key] === row[key]))) {
        throw Object.assign(new Error(`Unique constraint failed on ${group.join(', ')}`), { code: 'P2002' });
      }
    }
  }

  function write(model, row, data) {
    for (const [key, next] of Object.entries(data)) {
      const field = model.fields[key];
      if (!field) throw new Error(`${model.name} has no field "${key}"`);
      if (isRelation(field) || next === undefined) continue;
      row[key] = next && typeof next === 'object' && 'increment' in next ? row[key] + next.increment : next;
      checkValue(field.type, row[key]);
    }
    for (const [key, field] of Object.entries(model.fields)) if (field.touched) row[key] = new Date();
  }

  function insert(model, data) {
    const row = {};
    for (const [key, field] of Object.entries(model.fields)) {
      if (!isRelation(field)) row[key] = startingValue(field.isDefault) ?? null;
    }
    write(model, row, data);
    for (const [key, field] of Object.entries(model.fields)) {
      if (isRelation(field) || field.optional || row[key] !== null) continue;
      throw new Error(`${model.name}.${key} is missing`);
    }
    for (const [key, field] of Object.entries(model.fields)) {
      if (enums.has(field.type) && !new RegExp(`enum ${field.type} \\{[^}]*\\b${row[key]}\\b`).test(schema)) {
        throw new Error(`${row[key]} is not a ${field.type}`);
      }
    }
    checkUnique(model, row);
    model.rows.push(row);
    for (const [key, next] of Object.entries(data)) {
      const field = model.fields[key];
      if (!isRelation(field)) continue;
      const back = Object.values(models[field.type].fields).find((item) => item.type === model.name && item.link);
      [].concat(next.create).forEach((child) => insert(models[field.type], { ...child, [back.link[1]]: row[back.link[2]] }));
    }
    return row;
  }

  /** Removes a row and, as the schema asks, everything that belongs to it. */
  function remove(model, row) {
    const at = model.rows.indexOf(row);
    if (at < 0) return; // gone already, with the row it belonged to
    model.rows.splice(at, 1);
    for (const other of Object.values(models)) {
      for (const field of Object.values(other.fields)) {
        if (field.type !== model.name || !field.link) continue;
        other.rows.filter((item) => item[field.link[1]] === row[field.link[2]])
          .forEach((item) => { if (field.staysAlone) item[field.link[1]] = null; else remove(other, item); });
      }
    }
  }

  function table(model) {
    const find = (where) => model.rows.filter((row) => matches(model, row, where));
    const one = (where) => {
      const [row] = find(where);
      if (!row) throw Object.assign(new Error(`No ${model.name} to change`), { code: 'P2025' });
      return row;
    };
    const change = (row, data) => { write(model, row, data); checkUnique(model, row); return row; };
    return {
      findUnique: async ({ where, ...options }) => shape(model, find(where)[0], options),
      findFirst: async ({ where, ...options }) => shape(model, find(where)[0], options),
      findMany: async ({ where, orderBy, take, ...options } = {}) =>
        sorted(find(where), orderBy).slice(0, take).map((row) => shape(model, row, options)),
      count: async ({ where } = {}) => find(where).length,
      create: async ({ data, ...options }) => shape(model, insert(model, data), options),
      createMany: async ({ data, skipDuplicates }) => {
        let count = 0;
        for (const item of data) {
          try { insert(model, item); count += 1; } catch (error) { if (error.code !== 'P2002' || !skipDuplicates) throw error; }
        }
        return { count };
      },
      update: async ({ where, data, ...options }) => shape(model, change(one(where), data), options),
      updateMany: async ({ where, data }) => ({ count: find(where).map((row) => change(row, data)).length }),
      upsert: async ({ where, create, update, ...options }) => {
        const [row] = find(where);
        return shape(model, row ? change(row, update) : insert(model, create), options);
      },
      delete: async ({ where }) => { const row = one(where); remove(model, row); return row; },
      deleteMany: async ({ where } = {}) => {
        const rows = find(where);
        rows.forEach((row) => remove(model, row));
        return { count: rows.length };
      },
    };
  }

  const client = {
    $queryRaw: async () => [{ ok: 1 }],
    $disconnect: async () => {},
    /** A list of calls, or a function whose changes are undone when it throws. */
    $transaction: async (work) => {
      if (Array.isArray(work)) return Promise.all(work);
      const before = Object.values(models).map((model) => model.rows.map((row) => ({ ...row })));
      try {
        return await work(client);
      } catch (error) {
        Object.values(models).forEach((model, index) => { model.rows = before[index]; });
        throw error;
      }
    },
  };
  for (const [name, model] of Object.entries(models)) client[lower(name)] = table(model);

  /** For the tests: the rows as they are stored, and everything stored as one text. */
  client.rowsOf = (name) => models[name].rows;
  client.everything = () => JSON.stringify(Object.values(models).map((model) => model.rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([key, item]) => [key, item instanceof Uint8Array ? Buffer.from(item).toString('latin1') : item]),
  ))));
  return client;
}
