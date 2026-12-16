export declare const GENERATOR_NAME = "@buildaharness/app-generator";
export declare const GENERATOR_VERSION = "0.2.0";
/** The ranges written into a generated package.json. A minor version of a 0.x library is pinned (`^0.5.0` stays below 0.6). */
export declare const LIBRARIES: {
    readonly '@buildaharness/runtime': "^0.5.0";
    readonly '@buildaharness/app-node': "^0.3.0";
    readonly zod: "^3.23.8";
    readonly '@types/node': "^20.14.0";
    readonly typescript: "^5.4.5";
    readonly vitest: "^1.6.0";
};
