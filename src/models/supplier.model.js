import mongoose from 'mongoose';

const { Schema } = mongoose;

const supplierSchema = new Schema(
  {
    businessName: { type: String, required: true, maxlength: 150 },
    cuit: { type: String, default: undefined },
    phone: { type: String, maxlength: 30 },
    email: { type: String, maxlength: 254 },
    address: { type: String, maxlength: 200 },
    notes: { type: String, maxlength: 1000 },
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
        return ret;
      }
    }
  }
);

// El índice parcial solo alcanza al CUIT informado. Ausente, null y "" se
// convierten a `undefined` en el validador, por lo que no compiten (ADR-025).
supplierSchema.index(
  { cuit: 1 },
  { unique: true, partialFilterExpression: { cuit: { $type: 'string' } } }
);

export const SupplierModel = mongoose.models.Supplier || mongoose.model('Supplier', supplierSchema);
