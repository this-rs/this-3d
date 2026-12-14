export interface OwnedGeneration {
  tick(): number;
  dispose(): void;
}
export interface StagedReplacement<Request, Generation extends OwnedGeneration> {
  active(): Generation | undefined;
  stage(request: Request): Promise<void>;
  commit(): Generation;
  rollback(): boolean;
  close(): void;
}
export function createStagedReplacement<Request, Generation extends OwnedGeneration>(
  initial: Generation,
  prepare: (request: Request, baseTick: number) => Generation | Promise<Generation>,
): StagedReplacement<Request, Generation>;
