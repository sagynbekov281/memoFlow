import { Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    word: { type: Schema.Types.ObjectId, ref: 'Word', default: null, index: true },
    language: { type: String, required: true },
    expected: { type: String, required: true },
    transcript: { type: String, default: '' },
    score: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
schema.plugin(jsonPlugin);
export const PronunciationAttempt = model('PronunciationAttempt', schema);
