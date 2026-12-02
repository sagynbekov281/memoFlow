import { Schema } from 'mongoose';

/** Отдаём клиенту id вместо _id и убираем служебные поля. */
export function jsonPlugin(schema: Schema) {
  schema.set('toJSON', {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      delete ret._id;
      delete ret.passwordHash;
      return ret;
    },
  });
}
