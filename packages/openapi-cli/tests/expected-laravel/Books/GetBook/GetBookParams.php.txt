<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\GetBook;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Wire;

final readonly class GetBookParams implements Data
{
    public function __construct(
        #[Wire('book_id')]
        public string $bookId,
    ) {}
}
