import { InferSchemaType, Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    emoji: { type: String, default: '📁', maxlength: 8 },
    language: { type: String, default: null },
    shareCode: { type: String, default: null },
  },
  { timestamps: true }
);
schema.index({ user: 1, name: 1 }, { unique: true });
schema.index({ shareCode: 1 }, { unique: true, partialFilterExpression: { shareCode: { $type: 'string' } } });
schema.plugin(jsonPlugin);

export type IFolder = InferSchemaType<typeof schema>;
export const Folder = model('Folder', schema);
