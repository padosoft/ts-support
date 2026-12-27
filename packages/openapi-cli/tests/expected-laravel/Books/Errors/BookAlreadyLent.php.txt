<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\Errors;

use Padosoft\OpenApi\Problems\ApiProblem;

final class BookAlreadyLent extends ApiProblem
{
    public const CODE = 'book_already_lent';

    public const STATUS = 409;

    public function __construct(BookAlreadyLentDetails $details, ?string $detail = null)
    {
        parent::__construct(
            self::CODE,
            self::STATUS,
            'Book is already lent',
            $detail,
            $details,
            resolution: 'Lend it again after it is returned.',
        );
    }
}
