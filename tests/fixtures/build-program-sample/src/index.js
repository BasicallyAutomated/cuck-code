// The sample app's entry: every module exports selfTest(), which the unit check calls.
export const title = 'app.title';
export const selfTest = () => title.length > 0;
