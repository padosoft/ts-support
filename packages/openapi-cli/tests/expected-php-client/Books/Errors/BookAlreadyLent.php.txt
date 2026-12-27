<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\Errors;

use DateTimeImmutable;
use Padosoft\OpenApi\Client\ApiError;
use Padosoft\OpenApi\Client\Decode;
use stdClass;

/** Book is already lent */
final class BookAlreadyLent extends ApiError
{
    public const CODE = 'book_already_lent';

    public readonly BookAlreadyLentDetails $details;

    public function __construct(string $endpointId, int $status, stdClass $problem, ?DateTimeImmutable $retryAfter = null)
    {
        parent::__construct($endpointId, $status, $problem, $retryAfter);

        $this->details = Decode::object(BookAlreadyLentDetails::class, $problem->details ?? null);
    }
}
