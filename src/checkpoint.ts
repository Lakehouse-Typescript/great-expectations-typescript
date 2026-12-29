import type { Data } from './data.ts';
import type { Suite } from './suite.ts';
import type { ValidationResult } from './results.ts';
import { validate, type ValidationOptions } from './validate.ts';

export interface ValidationDefinition {
  name: string;
  suite: Suite;
  data: Data | (() => Data | Promise<Data>);
  options?: ValidationOptions;
}
export interface CheckpointResult {
  name: string;
  success: boolean;
  run_results: Record<string, ValidationResult>;
}
export interface CheckpointAction {
  on?: 'always' | 'success' | 'failure';
  run: (result: CheckpointResult) => void | Promise<void>;
}
export interface Checkpoint {
  name: string;
  validations: readonly ValidationDefinition[];
  actions?: readonly CheckpointAction[];
}
export async function runCheckpoint(
  checkpoint: Checkpoint,
  options: ValidationOptions = {},
): Promise<CheckpointResult> {
  const { name, validations, actions = [] } = checkpoint;
  if (!name.trim() || !validations.length)
    throw new Error('Provide a checkpoint name and at least one validation');
  const names = new Set<string>();
  for (const v of validations) {
    if (!v.name.trim() || names.has(v.name)) throw new Error('Expected unique validation names');
    names.add(v.name);
  }
  const entries: [string, ValidationResult][] = [];
  for (const definition of validations) {
    const { data, suite, options: local } = definition;
    const input = typeof data === 'function' ? await data() : data;
    entries.push([
      definition.name,
      validate(input, suite, {
        ...options,
        ...local,
        parameters: { ...options.parameters, ...local?.parameters },
      }),
    ]);
  }
  const success = entries.every(([, r]) => r.success);
  const result = { name, success, run_results: Object.fromEntries(entries) };
  for (const action of actions) {
    if (!action.on || action.on === 'always' || action.on === (success ? 'success' : 'failure'))
      await action.run(result);
  }
  return result;
}
