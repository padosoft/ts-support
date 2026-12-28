<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\LendBook;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Wire;

final readonly class LendBookParams implements Data
{
    public function __construct(
        #[Wire('book_id')]
        public string $bookId,
    ) {}
}
