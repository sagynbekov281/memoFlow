import { InferSchemaType, Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';
import { normalize } from '../lib/text';

const example = new Schema({ text: String, translation: String }, { _id: false });

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    language: { type: String, required: true },
    text: { type: String, required: true, trim: true, maxlength: 300 },
    textKey: { type: String, required: true },
    translation: { type: String, default: '' },
    meaning: { type: String, default: '' },
    partOfSpeech: { type: String, default: '' },
    transcription: { type: String, default: '' },
    grammar: { type: String, default: '' },
    usage: { type: String, default: '' },
    examples: { type: [example], default: [] },
    synonyms: { type: [String], default: [] },
    notes: { type: String, default: '', maxlength: 2000 },
    tags: { type: [String], default: [] },
    folder: { type: Schema.Types.ObjectId, ref: 'Folder', default: null },
    analyzed: { type: Boolean, default: true },
    status: { type: String, enum: ['new', 'learning', 'learned'], default: 'new' },
    srs: {
      ease: { type: Number, default: 2.5 },
      interval: { type: Number, default: 0 },
      repetitions: { type: Number, default: 0 },
      lapses: { type: Number, default: 0 },
      dueAt: { type: Date, default: () => new Date() },
      lastReviewedAt: { type: Date, default: null },
    },
    stats: {
      correct: { type: Number, default: 0 },
      wrong: { type: Number, default: 0 },
      avgTimeMs: { type: Number, default: null },
    },
    pronunciationBest: { type: Number, default: null },
    // навыки: понимание (пассивный запас) и использование (активный запас)
    skills: {
      recognition: { type: Number, default: 0 },
      recall: { type: Number, default: 0 },
      speaking: { type: Number, default: 0 },
      production: { type: Number, default: 0 },
    },
    level: { type: String, enum: ['none', 'passive', 'active'], default: 'none' },
    passiveSince: { type: Date, default: null },
    activeSince: { type: Date, default: null },
  },
  { timestamps: true }
);
schema.index({ user: 1, language: 1, textKey: 1 }, { unique: true });
schema.index({ user: 1, language: 1, status: 1, 'srs.dueAt': 1 });
schema.index({ user: 1, folder: 1 });
schema.index({ user: 1, language: 1, level: 1 });
schema.plugin(jsonPlugin);

export function makeTextKey(text: string): string {
  return normalize(text, false) || text.toLowerCase();
}

export type IWord = InferSchemaType<typeof schema>;
export const Word = model('Word', schema);
