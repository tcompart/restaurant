module.exports = {
  preset: "ts-jest",
  testEnvironment: 'node',
  collectCoverageFrom: ["src/**/*.[j|t]s", "!src/**/*.test.*"],
  transform: {"^.+\\.tsx?$": "ts-jest",},
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json", "node"],
  testResultsProcessor: "jest-junit",
  coverageReporters: ["json"],
  setupFiles: ["<rootDir>/jest.setup-env.js"],
  collectCoverage: true,
  maxWorkers: 1,
  coverageDirectory: 'coverage'
};