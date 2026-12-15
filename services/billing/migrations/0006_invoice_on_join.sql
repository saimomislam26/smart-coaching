-- A one-time fee (admission, registration, one-time) can be invoiced the moment a student joins the batch.
ALTER TABLE billing_settings ADD COLUMN invoice_on_join boolean NOT NULL DEFAULT true;
