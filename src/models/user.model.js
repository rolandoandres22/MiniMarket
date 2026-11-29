import mongoose from 'mongoose';

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    firstName: { type: String, required: true, trim: true, maxlength: 50 },
    lastName: { type: String, required: true, trim: true, maxlength: 50 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
      maxlength: 254
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, enum: ['admin', 'seller'] },
    isActive: { type: Boolean, required: true, default: true }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      /**
       * Serializa el usuario con `id` público y sin campos internos.
       * Quita explícitamente `passwordHash` para que el hash nunca llegue al JSON.
       * @param {import('mongoose').Document} doc Documento original de Mongoose.
       * @param {Object} ret Representación plana que se va a serializar.
       * @returns {Object} La representación pública del usuario.
       */
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.passwordHash;
        return ret;
      }
    }
  }
);

export const UserModel = mongoose.models.User || mongoose.model('User', userSchema);
