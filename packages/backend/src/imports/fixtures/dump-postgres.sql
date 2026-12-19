-- PostgreSQL database dump (synthetic)
SET statement_timeout = 0;
CREATE TABLE public.guests (id integer NOT NULL, name text, email text);
COPY public.guests (id, name, email) FROM stdin;
1	Fenna Bakker	fenna@example.test
2	Joris Smit	\N
\.
ALTER TABLE ONLY public.guests ADD CONSTRAINT guests_pkey PRIMARY KEY (id);
