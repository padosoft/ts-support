<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\LendBook;

use Padosoft\OpenApi\Http\Answer;
use Padosoft\OpenApi\Http\Reply;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Schemas\Loan;

final readonly class LendBookReply implements Reply
{
    private function __construct(private Answer $answer) {}

    public static function created(Loan $loan): self
    {
        return new self(Answer::json(201, $loan));
    }

    public function answer(): Answer
    {
        return $this->answer;
    }
}
