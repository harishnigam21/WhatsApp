"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("../frontend/node_modules/typescript");

const root = path.resolve(__dirname, "..");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith("@/") ? path.join(root, "frontend/src", name.slice(2)) : name, ...args);
};
require.extensions[".ts"] = (module, file) => {
  const result = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  module._compile(result.outputText, file);
};

const settle = async () => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
};

function fakeClock(t) {
  let now = 0;
  let id = 0;
  const tasks = new Map();
  const add = (run, delay, interval = 0) => {
    tasks.set(++id, { run, at: now + delay, interval });
    return id;
  };
  t.mock.method(global, "setTimeout", (run, delay) => add(run, delay));
  t.mock.method(global, "clearTimeout", (timer) => tasks.delete(timer));
  t.mock.method(global, "setInterval", (run, delay) => add(run, delay, delay));
  t.mock.method(global, "clearInterval", (timer) => tasks.delete(timer));
  const RealDate = Date;
  global.Date = class FakeDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [FakeDate.now()])); }
    static now() { return 1_800_000_000_000 + now; }
  };
  t.after(() => { global.Date = RealDate; });
  t.mock.method(performance, "now", () => now);

  return {
    get size() { return tasks.size; },
    async advance(ms) {
      const target = now + ms;
      while (true) {
        const next = [...tasks].filter(([, task]) => task.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [timer, task] = next;
        now = task.at;
        if (task.interval) task.at += task.interval;
        else tasks.delete(timer);
        task.run();
        await settle();
      }
      now = target;
      await settle();
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

module.exports = { fakeClock, deferred, settle };
