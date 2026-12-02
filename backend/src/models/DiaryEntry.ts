import { InferSchemaType, Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    language: { type: String, required: true },
    title: { type: String, default: '', maxlength: 120 },
    text: { type: String, required: true, maxlength: 5000 },
    check: {
      type: new Schema(
        {
          correctedText: String,
          comment: String,
          level: String,
          corrections: [{ original: String, corrected: String, explanation: String, _id: false }],
          checkedAt: Date,
        },
        { _id: false }
      ),
      default: null,
    },
  },
  { timestamps: true }
);
schema.index({ user: 1, language: 1, createdAt: -1 });
schema.plugin(jsonPlugin);

export type IDiaryEntry = InferSchemaType<typeof schema>;
export const DiaryEntry = model('DiaryEntry', schema);
