import { testRelations } from "./relation_test.js";

self.onmessage = ({ data: { school, relationIds, individually } }) => {
  const tests = individually ? relationIds.map(id => [id]) : [relationIds];
  for (const [index, ids] of tests.entries()) {
    const result = testRelations(school, ids);
    self.postMessage({ relationIds: ids, result, checked: index + 1, total: tests.length });
  }
};
