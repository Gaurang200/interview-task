/**
 * Cheap, dependency-free token estimate (~4 characters per token for English prose).
 * Chunk sizes are targets, not hard model limits, so an estimate is sufficient; swap in a real
 * tokenizer here (or pass `countTokens` to the chunker) once the embedding model is chosen.
 */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
