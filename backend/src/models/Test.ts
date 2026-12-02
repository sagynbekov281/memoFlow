import { Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';

const question = new Schema(
  {
    type: { type: String, enum: ['choice', 'reverse', 'typing', 'listening'], required: true },
    word: { type: Schema.Types.ObjectId, ref: 'Word', required: true },
    prompt: String,
    options: [String],
    speak: String,
    answer: { type: String, required: true },
  },
  { _id: false }
);

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    language: { type: String, required: true },
    questions: [question],
    correct: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    completedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
schema.plugin(jsonPlugin);
export const Test = model('Test', schema);
