import { Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    language: { type: String, required: true },
    level: { type: String, default: 'A2' },
    title: { type: String, default: '' },
    text: { type: String, required: true },
    translation: { type: String, default: '' },
    words: { type: [String], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
schema.index({ user: 1, language: 1, createdAt: -1 });
schema.plugin(jsonPlugin);
export const Story = model('Story', schema);
