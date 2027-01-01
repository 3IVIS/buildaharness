export class MemoryError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'MemoryError';
    }
}
