/** Starting checklists. The owner can change them on the Checklists screen. */
export const DEFAULT_CHECKLISTS = {
  plan: [
    'All screens or pages and the navigation between them are listed',
    'Each feature has clear acceptance criteria',
    'Files and modules to create or change are listed',
    'Empty, invalid and error cases are covered',
    'Assumptions and out-of-scope items are stated',
  ],
  design: [
    'Folder structure separates UI, logic and data',
    'Data models and their fields are defined',
    'Every screen has loading, empty and error states',
    'Layout works on small and large screens',
    'Colours, type and spacing are consistent',
  ],
  develop: [
    'User input is validated with clear messages',
    'Errors are handled and do not crash the app',
    'No secrets or passwords are written in the code',
    'No unused code, debug prints or TODOs',
    'Names and style follow the existing project',
  ],
  test: [
    'Main user flow has a test',
    'Invalid input has a test',
    'Data saving and loading has a test',
    'Edge cases from the plan have tests',
    'Build, lint and all tests pass',
  ],
};
