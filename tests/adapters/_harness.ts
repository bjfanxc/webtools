/**
 * 适配器测试极简断言框架（零依赖，仅用 node:assert）
 */
import assert from 'node:assert/strict';

export interface TestSuite {
  section(title: string): void;
  check(label: string, condition: unknown, detail?: unknown): void;
  equal<T>(label: string, actual: T, expected: T): void;
  deepEqual(label: string, actual: unknown, expected: unknown): void;
  throws(label: string, fn: () => unknown, pattern?: RegExp): void;
  finish(): void;
}

export function createSuite(name: string): TestSuite {
  let pass = 0;
  let fail = 0;
  const failures: string[] = [];

  const run = (label: string, fn: () => void): void => {
    try {
      fn();
      pass++;
      console.log(`  ✔ ${label}`);
    } catch (err) {
      fail++;
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${label} :: ${message.split('\n')[0]}`);
      console.log(`  ✘ ${label}\n      ${message.split('\n').slice(0, 10).join('\n      ')}`);
    }
  };

  return {
    section(title: string): void {
      console.log(`\n── ${title} ──`);
    },
    check(label: string, condition: unknown, detail?: unknown): void {
      run(label, () => {
        assert.ok(condition, detail === undefined ? '条件不成立' : String(detail));
      });
    },
    equal<T>(label: string, actual: T, expected: T): void {
      run(label, () => {
        assert.strictEqual(actual, expected);
      });
    },
    deepEqual(label: string, actual: unknown, expected: unknown): void {
      run(label, () => {
        assert.deepStrictEqual(actual, expected);
      });
    },
    throws(label: string, fn: () => unknown, pattern?: RegExp): void {
      run(label, () => {
        if (pattern) {
          assert.throws(fn, (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            assert.match(msg, pattern);
            return true;
          });
        } else {
          assert.throws(fn);
        }
      });
    },
    finish(): void {
      console.log(`\n========================================`);
      console.log(`${name}: ${pass} 通过 / ${fail} 失败`);
      if (fail > 0) {
        console.log('失败项:');
        failures.forEach((f) => console.log(`  - ${f}`));
        process.exit(1);
      }
      console.log('全部通过 ✔');
    },
  };
}

/** 先序遍历节点，回调返回 false 可提前终止 */
export function walkTree<T extends { children: T[] }>(
  nodes: readonly T[],
  visit: (node: T, parent: T | null, depth: number) => void,
  parent: T | null = null,
  depth = 0
): void {
  for (const n of nodes) {
    visit(n, parent, depth);
    walkTree(n.children, visit, n, depth + 1);
  }
}
