import { analyzeGeneration, extendedTests } from "./timetable_analysis.js";

self.onmessage = ({ data: { school, extended } }) => {
  const analyze = extended ? extendedTests : analyzeGeneration;
  const result = analyze(school, progress => self.postMessage({ progress }));
  self.postMessage({ result });
};
