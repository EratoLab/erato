export declare const RUNTIME_ARCHIVE: string;

export declare function readRuntimeArchive(
  archive?: string,
): Map<string, Buffer>;

export declare function unpackOfficeJsRuntime(cacheRoot: string): {
  version: string;
  dir: string;
};
