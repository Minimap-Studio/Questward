// The part of embedded-postgres that tests/db/commitments-race.test.ts uses. The
// package ships its own types, but this project's `moduleResolution` cannot find
// them through the package's `exports`.
declare module "embedded-postgres" {
  export default class EmbeddedPostgres {
    constructor(options: {
      databaseDir: string;
      user: string;
      password: string;
      port: number;
      persistent: boolean;
      postgresFlags?: string[];
      onLog?: (message: unknown) => void;
      onError?: (message: unknown) => void;
    });
    initialise(): Promise<void>;
    start(): Promise<void>;
    stop(): Promise<void>;
    createDatabase(name: string): Promise<void>;
  }
}
