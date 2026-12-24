import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { validationPipeOptions } from '../../common/validation';
import { CreateApplicationDto } from './create-application.dto';

const applicant = {
  fullName: 'Test Applicant',
  pan: 'ABCDE1234F',
  dob: '1990-01-01',
  mobile: '9876543210',
  employmentType: 'SALARIED',
  employmentTenureMonths: 24,
  monthlyIncome: 60000,
  obligations: 5000,
  numDependents: 1,
};
const application = { product: 'PL', requestedAmount: 200000, tenureMonths: 24, estimatedEmi: 9600 };

describe('CreateApplicationDto', () => {
  const pipe = new ValidationPipe(validationPipeOptions);
  const validate = (body: unknown) => pipe.transform(body, { type: 'body', metatype: CreateApplicationDto });

  it('accepts a complete application', async () => {
    await expect(validate({ applicant, application })).resolves.toBeInstanceOf(CreateApplicationDto);
  });

  it.each([
    ['an empty body', {}],
    ['no applicant', { application }],
    ['no application', { applicant }],
    ['a null applicant', { applicant: null, application }],
    ['an array as the applicant', { applicant: [], application }],
    ['a bad nested field', { applicant: { ...applicant, monthlyIncome: -1 }, application }],
  ])('rejects %s', async (_name, body) => {
    await expect(validate(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
