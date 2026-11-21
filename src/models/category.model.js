import mongoose from 'mongoose';

import { normalizeCategoryName } from '../utils/normalize.js';

const { Schema } = mongoose;

const categorySchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    nameNormalized: { type: String, required: true, maxlength: 100, unique: true },
    description: { type: String, maxlength: 500 },
    isActive: { type: Boolean, required: true, default: true }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.nameNormalized;
        return ret;
      }
    }
  }
);

// El campo derivado se recalcula en cada guardado de documento. Los servicios
// además lo envían explícitamente en findByIdAndUpdate.
categorySchema.pre('validate', function deriveNameNormalized() {
  if (typeof this.name === 'string') {
    this.nameNormalized = normalizeCategoryName(this.name);
  }
});

export const CategoryModel = mongoose.models.Category || mongoose.model('Category', categorySchema);
